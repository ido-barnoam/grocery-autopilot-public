# Grocery Autopilot

Read README.md and DESIGN.md before any work. The setup order is in BUILD_PROMPT.md.

## How to work with the owner
- The owner is probably not a developer. Explain each step in plain words before you do it, and say exactly what to click or type when a step needs them.
- Never ask them to paste passwords, PINs, tokens, database addresses or session files into the chat.
- Never read, print or search inside `secrets.env`, `vercel.env` or `sessions/`. You may open `secrets.env` in TextEdit for the owner to fill in (`open -e secrets.env`). `npm run -s make-secrets` lists the names that are still empty, without values.
- Don't run `npm run -s duet` yourself. Its output contains a token, so the owner runs it in Terminal.

## Hard rules
- Never write checkout, payment or delivery-slot code.
- Never retry after a Shufersal 403/429, challenge page or failed login. Stop and tell the owner.
- Tests run offline. Do not call a real Shufersal account from tests.
- Vercel never contacts Shufersal. Only the Mac does.
- Stay inside the free plans in DESIGN.md section 6. Ask before anything that costs money.
