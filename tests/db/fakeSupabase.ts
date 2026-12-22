// A real Postgres (PGlite) running the real schema.sql, behind the few
// supabase-js calls the adapter makes. It has no table select on purpose:
// the real API caps those at a row limit, so loading must use the function.

import { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const schema = readFileSync(join(__dirname, '../../supabase/schema.sql'), 'utf8');

export async function createProject() {
  const pg = new PGlite();
  // What a Supabase project provides before schema.sql is run, including its
  // open default access for `anon`, which schema.sql has to take away.
  await pg.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    grant usage on schema auth, public to anon, authenticated;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  await pg.exec(schema);

  function clientFor(userId: string | null): SupabaseClient {
    async function run(sql: string, params: unknown[]) {
      try {
        const rows = await pg.transaction(async (tx) => {
          await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
          await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);
          return (await tx.query<Record<string, unknown>>(sql, params)).rows;
        });
        return { data: rows as unknown, error: null, status: 200 };
      } catch (err) {
        const { code, message } = err as { code?: string; message: string };
        return { data: null, error: { code, message }, status: userId ? 400 : 401 };
      }
    }
    const quote = (name: string) => `"${name}"`;

    return {
      from: (table: string) => ({
        upsert(row: Record<string, unknown>, { onConflict }: { onConflict: string }) {
          const columns = Object.keys(row);
          return run(
            `insert into ${quote(table)} (${columns.map(quote)})
             values (${columns.map((_, i) => `$${i + 1}`)})
             on conflict (${onConflict.split(',').map(quote)})
             do update set ${columns.map((c) => `${quote(c)} = excluded.${quote(c)}`)}`,
            Object.values(row)
          );
        },
        update: (patch: Record<string, unknown>) => ({
          eq: (column: string, value: string) => ({
            select: (returning: string) =>
              run(
                `update ${quote(table)}
                 set ${Object.keys(patch).map((c, i) => `${quote(c)} = $${i + 2}`)}
                 where ${quote(column)} = $1 returning ${quote(returning)}`,
                [value, ...Object.values(patch)]
              )
          })
        }),
        delete: () => ({
          eq: (column: string, value: string) =>
            run(`delete from ${quote(table)} where ${quote(column)} = $1`, [value])
        })
      }),
      async rpc(name: string, args: Record<string, unknown> = {}) {
        const params = Object.keys(args).map((arg, i) => `${arg} => $${i + 1}`);
        const result = await run(`select ${name}(${params}) as result`, Object.values(args));
        const rows = result.data as { result: unknown }[] | null;
        return { ...result, data: rows && rows[0].result };
      },
      auth: { signOut: async () => ({ error: null }) }
    } as unknown as SupabaseClient;
  }

  return { pg, schema, clientFor };
}
