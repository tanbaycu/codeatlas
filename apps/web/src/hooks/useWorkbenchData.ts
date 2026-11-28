import { useCallback, useEffect, useState } from 'react';
import { ApiRequestError, listRepos } from '../api/client.js';
import type { IndexResponse, RepoListItem } from '../types/codeatlas.js';

export function useWorkbenchRepos() {
  const [repos, setRepos] = useState<RepoListItem[]>([]);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await listRepos();
      setRepos(response.repos);
      setActiveRepoId((prev) => {
        if (prev && response.repos.some((r) => r.repoId === prev)) {
          return prev;
        }
        return response.repos[0]?.repoId ?? null;
      });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setError(`[${err.code}] ${err.message}`);
      } else {
        setError(err instanceof Error ? err.message : 'Không thể tải danh sách repository.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const registerIndexedRepo = useCallback((result: IndexResponse) => {
    setRepos((prev) => {
      const filtered = prev.filter((item) => item.repoId !== result.repo.repoId);
      return [result.repo, ...filtered];
    });
    setActiveRepoId(result.repo.repoId);
  }, []);

  const upsertRepoItem = useCallback((repo: RepoListItem) => {
    setRepos((prev) => prev.map((item) => (item.repoId === repo.repoId ? repo : item)));
  }, []);

  const activeRepo = repos.find((r) => r.repoId === activeRepoId) ?? null;

  return {
    repos,
    activeRepo,
    activeRepoId,
    setActiveRepoId,
    loading,
    error,
    refresh,
    registerIndexedRepo,
    upsertRepoItem,
  };
}
