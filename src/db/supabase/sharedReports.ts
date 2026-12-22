// Public links to a report. The table is as private as the others; a visitor
// can only ask for one report by its unguessable id.

import { account } from '../../config/account';
import { builtInConnection, getConnection } from '../../config/connection';
import type { SharedReport } from '../../features/report/reportData';
import { supabaseClient, unwrap, visitorClient } from './supabaseDatabase';

const table = () => {
  const connection = getConnection();
  if (connection?.kind !== 'supabase' || !account) throw new Error('Not signed in to Supabase');
  return supabaseClient(connection, account.email).from('sharedReports');
};

/** The id of the period's link, or null when it is not shared. */
export async function findSharedReport(period: string): Promise<string | null> {
  const row = unwrap<{ id: string } | null>(
    await table().select('id').eq('period', period).maybeSingle()
  );
  return row?.id ?? null;
}

/** Sharing a period again updates what its existing link shows. */
export async function shareReport(period: string, data: SharedReport): Promise<string> {
  return unwrap<{ id: string }>(
    await table().upsert({ period, data }, { onConflict: 'user_id,period' }).select('id').single()
  ).id;
}

export async function stopSharingReport(period: string): Promise<void> {
  unwrap(await table().delete().eq('period', period));
}

/** For visitors. Null when the link is wrong or no longer shared. */
export async function loadSharedReport(id: string): Promise<SharedReport | null> {
  const project = builtInConnection();
  if (!project) return null;
  return unwrap<SharedReport | null>(
    await visitorClient(project).rpc('cashflow_shared_report', { report_id: id })
  );
}
