import { supabase } from '@/lib/supabase';
import type { AnyRow } from '@/types';

export const err = (e: unknown): string => {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    const o = e as {
      message?: unknown;
      error_description?: unknown;
      details?: unknown;
      hint?: unknown;
    };
    const msg =
      typeof o.message === 'string' && o.message
        ? o.message
        : typeof o.error_description === 'string' && o.error_description
        ? o.error_description
        : '';
    if (msg) {
      const extra = [o.details, o.hint]
        .filter((x): x is string => typeof x === 'string' && x.length > 0)
        .join(' · ');
      return extra ? `${msg} (${extra})` : msg;
    }
    try {
      return JSON.stringify(e);
    } catch {
      /* ignore */
    }
  }
  return String(e);
};

const must = <T,>(result: { data: T; error: any }): T => {
  if (result.error) throw new Error(err(result.error));
  return result.data;
};

function requireClient() {
  if (!supabase) {
    throw new Error('Supabase is not configured. Check your .env credentials.');
  }
  return supabase;
}

export async function rows(table: string, limit = 300, sort = 'created_at'): Promise<AnyRow[]> {
  const client = requireClient();
  const r = await client.from(table).select('*').order(sort, { ascending: false }).limit(limit);
  return must(r) ?? [];
}

export async function insert(table: string, values: AnyRow) {
  const client = requireClient();
  return must(await client.from(table).insert(values).select().single());
}

export async function update(table: string, id: string, values: AnyRow) {
  const client = requireClient();
  return must(await client.from(table).update(values).eq('id', id).select().single());
}

export async function rpc<T = any>(fn: string, values: AnyRow = {}): Promise<T> {
  const client = requireClient();
  return must(await client.rpc(fn, values)) as T;
}

export async function invoke<T = unknown>(fn: string, body: object): Promise<T> {
  const client = requireClient();
  const { data, error } = await client.functions.invoke(fn, { body });
  if (error) throw new Error(err(error));
  if ((data as any)?.error) throw new Error(String((data as any).error));
  return data as T;
}

export async function getCount(table: string, filter?: [string, string]) {
  const client = requireClient();
  let q = client.from(table).select('*', { head: true, count: 'exact' });
  if (filter) q = q.eq(filter[0], filter[1]);
  const { count, error } = await q;
  if (error) throw new Error(err(error));
  return count ?? 0;
}
