/**
 * Staff-only reads of the browser error log (client_error_log) for the
 * Moderator "Site errors" tab. Both RPCs check is_staff() server-side.
 */

import { supabase } from '../lib/supabase';
import { isMissingRpcError } from '../utils/abuseErrors';

/** Errors grouped by message (supabase_launch_prep.sql). */
export async function fetchClientErrors(hours, limit = 100) {
  const { data, error } = await supabase.rpc('get_client_errors', {
    p_hours: hours,
    p_limit: limit,
  });
  if (error) {
    if (isMissingRpcError(error)) return { rows: [], missing: true };
    throw error;
  }
  return { rows: Array.isArray(data) ? data : [], missing: false };
}

/** Error counts per hour or day (supabase_client_error_timeline.sql). */
export async function fetchClientErrorTimeline(hours) {
  const { data, error } = await supabase.rpc('get_client_error_timeline', {
    p_hours: hours,
  });
  if (error) {
    if (isMissingRpcError(error)) return { rows: [], missing: true };
    throw error;
  }
  return { rows: Array.isArray(data) ? data : [], missing: false };
}
