#!/bin/sh
# The weekly job (DESIGN.md 4.4, D7). macOS's own scheduler, launchd, starts the fill every week
# on the day and hour in config/schedule.json (Saturday 18:00 unless you change it). If the laptop
# is asleep then, it starts when the laptop wakes. It is also started every half hour for the next
# 3.5 hours. Those runs do something only when every earlier run that day lost the internet
# connection; otherwise they stop at once.
# After changing config/schedule.json, run install again.
#   npm run -s job -- install   install the weekly job (run again after moving the project folder)
#   npm run -s job -- check     run the read-only check the way the job runs, then remove the check job
#   npm run -s job -- rehearse [minutes]
#                               a one-off copy of the weekly job, in 5 minutes (or the minutes given).
#                               It fills the real cart and emails, like the weekly job, then removes itself.
#   npm run -s job -- status    is the job installed, and the end of its log
#   npm run -s job -- remove    remove the weekly job
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
LABEL=com.grocery-autopilot.fill
CHECK_LABEL=com.grocery-autopilot.fill-check
REHEARSAL_LABEL=com.grocery-autopilot.fill-rehearsal
AGENTS="$HOME/Library/LaunchAgents"
LOGDIR="$HOME/Library/Logs/grocery-autopilot"
DOMAIN="gui/$(id -u)"
NODE=$(command -v node || true)
TSX="$ROOT/node_modules/tsx/dist/cli.mjs"

need_tools() {
  if [ -z "$NODE" ]; then echo "FAIL: Node is not installed or not on PATH."; exit 1; fi
  case "$("$NODE" -v)" in
    v22.*) ;;
    *) echo "FAIL: the job needs Node 22; this is $("$NODE" -v)."; exit 1 ;;
  esac
  if [ ! -f "$TSX" ]; then echo "FAIL: run npm install in $ROOT first."; exit 1; fi
}

# The day and times from config/schedule.json: DAY (Saturday), WEEKDAY (6), HOUR (18), START (18:00), LAST (21:30).
read_schedule() {
  LINE=$(cd "$ROOT" && "$NODE" "$TSX" -e "import('./lib/time.ts').then((t) => console.log([t.SCHEDULE.day, t.SCHEDULE.weekday, t.SCHEDULE.hour, t.startClock(), t.lastSlot()].join(' ')))")
  set -- $LINE
  DAY=$1; WEEKDAY=$2; HOUR=$3; START=$4; LAST=$5
}

# The weekly start times, as plist XML: the start, then every half hour (lib/time.ts retrySlots).
weekly_slots() {
  echo '<key>StartCalendarInterval</key><array>'
  for hour in "$HOUR" $((HOUR + 1)) $((HOUR + 2)) $((HOUR + 3)); do
    for minute in 0 30; do
      echo "<dict><key>Weekday</key><integer>$WEEKDAY</integer><key>Hour</key><integer>$hour</integer><key>Minute</key><integer>$minute</integer></dict>"
    done
  done
  echo '</array>'
}

# fill_args <extra argument or empty>: the program the job starts, as plist XML.
fill_args() {
  extra=""
  if [ -n "$1" ]; then extra="<string>$1</string>"; fi
  echo "<string>$NODE</string><string>$TSX</string><string>laptop/fill.ts</string>$extra"
}

# write_plist <label> <file> <log> <schedule xml> <program xml>
write_plist() {
  cat > "$2" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$1</string>
  <key>ProgramArguments</key>
  <array>
    $5
  </array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  $4
  <key>StandardOutPath</key><string>$3</string>
  <key>StandardErrorPath</key><string>$3</string>
</dict>
</plist>
EOF
  plutil -lint "$2" > /dev/null
}

case "${1:-}" in
  install)
    need_tools
    read_schedule
    mkdir -p "$AGENTS" "$LOGDIR"
    PLIST="$AGENTS/$LABEL.plist"
    write_plist "$LABEL" "$PLIST" "$LOGDIR/fill.log" \
      "$(weekly_slots)" "$(fill_args "")"
    launchctl bootout "$DOMAIN" "$PLIST" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "PASS: the weekly job is installed. It runs every $DAY at $START, or when the laptop wakes after that."
    echo "If a run loses the internet connection, it tries again every half hour until $LAST."
    echo "Log: $LOGDIR/fill.log"
    ;;
  check)
    need_tools
    mkdir -p "$AGENTS" "$LOGDIR"
    PLIST="$AGENTS/$CHECK_LABEL.plist"
    LOG="$LOGDIR/check.log"
    rm -f "$LOG"
    write_plist "$CHECK_LABEL" "$PLIST" "$LOG" '<key>RunAtLoad</key><true/>' "$(fill_args --check)"
    launchctl bootout "$DOMAIN" "$PLIST" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "Running the check the way the weekly job runs (up to 3 minutes)..."
    i=0
    while [ $i -lt 90 ] && ! grep -q "CHECK DONE" "$LOG" 2>/dev/null; do sleep 2; i=$((i + 1)); done
    launchctl bootout "$DOMAIN" "$PLIST" 2>/dev/null || true
    rm -f "$PLIST"
    if [ -f "$LOG" ]; then cat "$LOG"; else echo "FAIL: the check did not start. Tell Claude."; fi
    ;;
  rehearse)
    need_tools
    MINUTES=${2:-5}
    case "$MINUTES" in
      [2-9]|[1-5][0-9]|60) ;;
      *) echo "FAIL: give a number of minutes from 2 to 60."; exit 2 ;;
    esac
    mkdir -p "$AGENTS" "$LOGDIR"
    PLIST="$AGENTS/$REHEARSAL_LABEL.plist"
    # The run time, as month, day, hour and minute. A date this specific happens once.
    set -- $(date -v+"${MINUTES}"M "+%m %d %H %M")
    MONTH=$(expr "$1" + 0); DAY=$(expr "$2" + 0); HOUR=$(expr "$3" + 0); MINUTE=$(expr "$4" + 0)
    WHEN=$(date -v+"${MINUTES}"M "+%H:%M")
    # After the fill, the job deletes its own file and unloads itself, so it never runs again.
    PROGRAM="<string>/bin/sh</string><string>-c</string><string>'$NODE' '$TSX' laptop/fill.ts --rehearse; rm -f '$PLIST'; launchctl bootout $DOMAIN/$REHEARSAL_LABEL</string>"
    write_plist "$REHEARSAL_LABEL" "$PLIST" "$LOGDIR/fill.log" \
      "<key>StartCalendarInterval</key><dict><key>Month</key><integer>$MONTH</integer><key>Day</key><integer>$DAY</integer><key>Hour</key><integer>$HOUR</integer><key>Minute</key><integer>$MINUTE</integer></dict>" \
      "$PROGRAM"
    launchctl bootout "$DOMAIN" "$PLIST" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "PASS: the rehearsal is set for $WHEN today."
    echo "You can close the laptop lid now and open it after $WHEN, to test the catch-up on wake too."
    echo "To see what happened: npm run -s job -- status"
    ;;
  status)
    need_tools
    read_schedule
    if launchctl print "$DOMAIN/$REHEARSAL_LABEL" > /dev/null 2>&1; then
      echo "Rehearsal: waiting to run (it removes itself after it runs)."
    fi
    if launchctl print "$DOMAIN/$LABEL" > /dev/null 2>&1; then
      if grep -q "<key>Weekday</key><integer>$WEEKDAY</integer><key>Hour</key><integer>$HOUR</integer>" "$AGENTS/$LABEL.plist" 2>/dev/null; then
        echo "Installed: the job is set for $DAY $START, and tries again every half hour until $LAST after a lost connection."
      else
        echo "Installed, but for another day or hour than config/schedule.json says. Run: npm run -s job -- install"
      fi
      launchctl print "$DOMAIN/$LABEL" | grep -E "last exit code|runs =" || true
    else
      echo "Not installed. Run: npm run -s job -- install"
    fi
    if [ -f "$LOGDIR/fill.log" ]; then echo "--- end of $LOGDIR/fill.log ---"; tail -n 20 "$LOGDIR/fill.log"; fi
    ;;
  remove)
    for l in "$LABEL" "$REHEARSAL_LABEL"; do
      launchctl bootout "$DOMAIN" "$AGENTS/$l.plist" 2>/dev/null || true
      rm -f "$AGENTS/$l.plist"
    done
    echo "Removed the weekly job. The log is kept in $LOGDIR."
    ;;
  *)
    echo "Use: install | check | rehearse [minutes] | status | remove"
    exit 2
    ;;
esac
