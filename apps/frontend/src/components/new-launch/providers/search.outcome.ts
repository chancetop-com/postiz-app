export type SearchOutcomeStatus = 'ok' | 'no_permission' | 'error';

export interface SearchOutcome<T> {
  status: SearchOutcomeStatus;
  data: T[];
}

// Provider functions may answer with a plain array (TikTok's locationSearch)
// or with a structured outcome (Facebook's and Instagram's Page search, which
// distinguish permission/request failures from a genuine empty result).
//
// The integrations controller turns a thrown non-auth error into the literal
// `false`. That is a request failure, never a genuine empty result, so it must
// not collapse into the empty-results state.
export const normalizeSearchOutcome = <T>(result: any): SearchOutcome<T> => {
  if (Array.isArray(result)) {
    return { status: 'ok', data: result };
  }

  const status: SearchOutcomeStatus =
    result === false
      ? 'error'
      : result?.status === 'no_permission'
      ? 'no_permission'
      : result?.status === 'error'
      ? 'error'
      : 'ok';

  return {
    status,
    data: Array.isArray(result?.data) ? result.data : [],
  };
};
