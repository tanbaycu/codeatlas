import { describe, expect, it } from 'vitest';
import {
  GitHubSourceError,
  GitHubSourceManager,
} from '../../src/indexer/GitHubSourceManager.js';

describe('GitHubSourceManager validation', () => {
  it('accepts valid HTTPS GitHub repository URLs and normalizes them', () => {
    expect(GitHubSourceManager.validateRepoUrl('https://github.com/facebook/react')).toEqual({
      owner: 'facebook',
      repo: 'react',
      canonicalUrl: 'https://github.com/facebook/react',
      cleanUrl: 'https://github.com/facebook/react.git',
    });

    expect(
      GitHubSourceManager.validateRepoUrl('  https://github.com/my_org-1/code.atlas.git/  '),
    ).toEqual({
      owner: 'my_org-1',
      repo: 'code.atlas',
      canonicalUrl: 'https://github.com/my_org-1/code.atlas',
      cleanUrl: 'https://github.com/my_org-1/code.atlas.git',
    });

    expect(GitHubSourceManager.isGitHubUrl('https://github.com/vercel/next.js')).toBe(true);
  });

  it('rejects non-GitHub, non-HTTPS, path-traversal, and shell-injection URLs', () => {
    const invalidUrls = [
      '',
      '   ',
      'http://github.com/owner/repo',
      'git@github.com:owner/repo.git',
      'ssh://git@github.com/owner/repo.git',
      'file:///tmp/repo',
      'https://gitlab.com/owner/repo',
      'https://github.com/owner/repo/tree/main',
      'https://github.com/owner/repo?foo=bar',
      'https://github.com/owner/repo#readme',
      'https://github.com/owner/repo;rm -rf /',
      'https://github.com/owner/$(whoami)',
      'https://github.com/owner/`id`',
      'https://github.com/../repo',
      'https://github.com/owner/..',
      'https://github.com/owner/.',
      'https://github.com/owner/repo\nhttps://evil.com',
    ];

    for (const url of invalidUrls) {
      expect(GitHubSourceManager.isGitHubUrl(url)).toBe(false);
      expect(() => GitHubSourceManager.validateRepoUrl(url)).toThrowError(
        GitHubSourceError,
      );
    }
  });

  it('validates git branch names against option injection and invalid refs', () => {
    expect(GitHubSourceManager.validateBranchName('main')).toBe('main');
    expect(GitHubSourceManager.validateBranchName('feature/code-atlas_1.0')).toBe(
      'feature/code-atlas_1.0',
    );

    const dangerousBranches = [
      '',
      '--upload-pack=evil',
      '-c',
      'main..dev',
      'feature@{0}',
      '/leading',
      'trailing/',
      'branch.lock',
      'has space',
      'semi;colon',
    ];

    for (const branch of dangerousBranches) {
      expect(() => GitHubSourceManager.validateBranchName(branch)).toThrowError(
        GitHubSourceError,
      );
    }
  });
});
