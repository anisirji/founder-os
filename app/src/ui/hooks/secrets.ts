import { useCommandMutation, useCommandQuery } from '../lib/query';

/** Which secrets are stored (booleans only). */
export function useSecretStatus(names: string[]) {
  return useCommandQuery('get_secret_status', { names }, { entities: ['secrets'] });
}

export function useSetSecret() {
  return useCommandMutation('set_secret');
}
