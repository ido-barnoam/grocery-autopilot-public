const BASE_URL = 'https://app.buymeapie.com';

export class BmapError extends Error {}

export type BmapList = { id: string; name: string };
export type BmapItem = { id: string; title: string; amount?: string | null; is_purchased?: boolean; deleted?: boolean };

/** Client for Buy Me a Pie's unofficial API. One attempt per call, no retries. */
export class BmapClient {
  private readonly authorization: string;

  constructor(login: string, pin: string) {
    this.authorization = `Basic ${Buffer.from(`${login}:${pin}`, 'utf8').toString('base64')}`;
  }

  static fromEnv(): BmapClient {
    const login = process.env['BUYMEAPIE_LOGIN'];
    const pin = process.env['BUYMEAPIE_PIN'];
    if (!login || !pin) throw new BmapError('BUYMEAPIE_LOGIN and BUYMEAPIE_PIN are not set.');
    return new BmapClient(login, pin);
  }

  private async request<T>(method: string, endpoint: string, body?: unknown): Promise<T> {
    const response = await fetch(`${BASE_URL}/${endpoint}`, {
      method,
      headers: {
        Authorization: this.authorization,
        Origin: BASE_URL,
        Accept: 'application/json, text/plain, */*',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    // Any 2xx is success: DELETE answers 204 No Content (Phase 0).
    if (!response.ok) {
      throw new BmapError(`Buy Me a Pie answered ${response.status} to ${method} ${endpoint.split('/')[0]}: ${text.slice(0, 200)}`);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  lists = () => this.request<BmapList[]>('GET', 'lists');

  async items(listId: string): Promise<BmapItem[]> {
    return (await this.request<BmapItem[]>('GET', `lists/${listId}/items`)).filter((i) => !i.deleted);
  }

  async unpurchased(listId: string): Promise<BmapItem[]> {
    return (await this.items(listId)).filter((i) => !i.is_purchased);
  }

  addItem = (listId: string, title: string, amount = '') =>
    this.request<BmapItem>('POST', `lists/${listId}/items`, { amount, is_purchased: false, title });

  /** The same body the app sends: title and amount are kept, only the purchased flag changes. */
  markPurchased = (listId: string, item: BmapItem) =>
    this.request<unknown>('PUT', `lists/${listId}/items/${item.id}`, { title: item.title, amount: item.amount ?? '', is_purchased: true });

  /** The list named in BUYMEAPIE_LIST_NAME. */
  async householdList(): Promise<BmapList> {
    return findList(await this.lists(), process.env['BUYMEAPIE_LIST_NAME']);
  }
}

/** Exact name after trimming. Never guesses: no match is an error that names what was found. */
export function findList(lists: BmapList[], wanted: string | undefined): BmapList {
  if (!wanted?.trim()) throw new BmapError('BUYMEAPIE_LIST_NAME is not set.');
  const found = lists.find((l) => l.name.trim() === wanted.trim());
  if (!found) throw new BmapError(`No list named "${wanted.trim()}". Lists found: ${lists.map((l) => `"${l.name}"`).join(', ') || '(none)'}`);
  return found;
}

/** Case-insensitive, trimmed, inner spaces collapsed. */
export const sameTitle = (a: string, b: string) => {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('he');
  return norm(a) === norm(b);
};
