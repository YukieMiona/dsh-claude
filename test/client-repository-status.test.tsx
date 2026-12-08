// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { clearRepositoryDockOpen } from '../src/client/repository-dock-open.ts'
import { composeConflictsPrompt } from '../src/client/pr-feedback-api.ts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ClaudeDiffPanel, actionLabel, expandDiffRows, numberDiffLines, parseUnifiedDiff, rangeCommentAnchor, repositoryActionAvailability } from '../src/client/ClaudeDiffPanel.tsx'
import { ClaudeRepositoryLine, ClaudeRepositoryStatus, PullRequestHoverCard, repositorySummary, repositoryTone, updateBranchMounted } from '../src/client/ClaudeRepositoryStatus.tsx'
import { applyLinkedRepositoriesMode } from '../src/client/linked-repositories-mode.ts'
import { nextActionToast } from '../src/client/action-toast.tsx'
import type { ClaudeCodeSettingsKey } from '../src/client/locales.ts'
import type { ClaudeClientProjection } from '../src/client/projection.ts'
import * as styles from '../src/client/styles.ts'

const repository = {
  status: 'ready' as const,
  cwd: '/repo',
  root: '/repo',
  branch: 'feature/status',
  detached: false,
  worktree: true,
  dirty: true,
  upstream: true,
  ahead: 0,
  behind: 0,
  remote: 'Mercaso/premier-store-os',
  pullRequest: {
    number: 12,
    title: 'Repository status',
    url: 'https://github.com/Mercaso/premier-store-os/pull/12',
    state: 'open' as const,
    draft: false,
    review: 'approved' as const,
    checks: 'passing' as const,
    mergeState: 'CLEAN',
    author: 'norman-else',
    createdAt: '2026-08-21T13:00:00.000Z',
    baseBranch: 'master',
  },
  diff: {
    additions: 2,
    deletions: 1,
    files: 1,
    truncated: false,
    patch: 'diff --git a/src/file.ts b/src/file.ts\nindex 111..222 100644\n--- a/src/file.ts\n+++ b/src/file.ts\n@@ -1,2 +1,3 @@\n-old\n+new\n+more\n context\n',
  },
}

const projection: ClaudeClientProjection = {
  schemaVersion: 1,
  revision: 1,
  owned: true,
  commands: [],
  activities: [],
  repository,
}

const copy: Partial<Record<ClaudeCodeSettingsKey, string>> = {
  repositoryOpen: 'Show repository details',
  repositoryPanel: 'Repository status',
  repositoryClose: 'Close repository panel',
  repositorySection: 'Repository',
  repositoryStatus: 'Status',
  repositoryAvailable: 'Available',
  repositoryLocal: 'Local repository',
  repositoryCwd: 'Session directory',
  repositoryRoot: 'Repository root',
  repositoryBranch: 'Branch',
  repositoryWorktree: 'Worktree',
  repositoryWorktreeLabel: 'Git worktree',
  conflictBadge: '{operation}: {count} conflict(s)',
  conflictBadgeReady: 'Continue {operation}',
  conflictOperation_rebase: 'Rebase',
  repositoryDetached: 'Detached HEAD',
  repositoryChanges: 'Changes',
  repositoryModified: 'Modified',
  repositoryClean: 'Clean',
  repositoryPullRequest: 'Pull request',
  repositoryPr: 'PR #{number}',
  repositoryPrState: 'PR state',
  repositoryState_open: 'Open',
  repositoryState_merged: 'Merged',
  repositoryMergedAgo: '{age} ago',
  repositoryChecks: 'Checks',
  repositoryLinked: 'Linked repository',
  dockThisSession: 'This session',
  dockOtherCheckouts: 'Other checkouts',
  dockExpand: 'Show git and loop details',
  dockCollapse: 'Hide git and loop details',
  loopBarLabel: 'Loop',
  loopDue: 'due now',
  loopRunNow: 'Run now',
  loopStop: 'Stop loop',
  repositoryChecks_passing: 'Checks passing',
  repositoryReview: 'Review',
  repositoryReview_approved: 'Approved',
  repositoryMergeState: 'Merge state',
  repositoryOpenPr: 'Open on GitHub',
  yes: 'Yes',
  no: 'No',
  diffOpen: 'View working tree diff',
  diffClose: 'Close diff panel',
  diffFiles: '{count} modified file(s)',
  diffTruncated: 'Diff truncated',
  diffElided: 'Skipped {count} oversized: {files}',
  diffEmpty: 'No tracked changes',
  diffFilesShort: '{count} files',
  repositoryMergeMenu: 'Open merge options',
  diffMergePr: 'Merge',
  repositoryChecksOpen: 'Show failing checks',
  repositoryUpdateBranch: 'Update branch',
  diffUpdateBranchBehind: '{count} behind {base}',
  autoFixLabel: 'Auto fix',
  autoFixTitle: 'Watch and fix',
  cleanupButton: 'Clean up',
}

const t = (key: ClaudeCodeSettingsKey, params?: Record<string, unknown>): string => {
  let value = copy[key] ?? key
  for (const [name, replacement] of Object.entries(params ?? {})) value = value.replace(`{${name}}`, String(replacement))
  return value
}

function hook(value: ClaudeClientProjection) {
  return <T,>(selector: (projection: ClaudeClientProjection) => T): T => selector(value)
}

function sessionsHook(blank: boolean) {
  return <T,>(selector: (sessions: { readonly byId: Readonly<Record<string, { readonly blank: boolean; readonly running?: boolean } | undefined>> }) => T): T => selector({
    byId: { session: { blank } },
  })
}

// The dock is one line that opens a panel holding each row and its controls.
// The tests of those controls read them with the panel open, which is what
// the 'expanded' setting gives a user; the dock's own tests set their mode.
beforeEach(() => {
  applyLinkedRepositoriesMode('expanded')
  clearRepositoryDockOpen()
})

describe('Claude repository status UI', () => {
  it('names the files the diff left out for size', () => {
    const elided = { ...projection, repository: { ...repository, diff: { ...repository.diff!, elided: ['pnpm-lock.yaml', 'dist/bundle.js'] } } }
    const markup = renderToStaticMarkup(<ClaudeDiffPanel
      useClaudeProjection={hook(elided as ClaudeClientProjection)}
      t={t}
      sessionId="session"
      closeDetails={vi.fn()}
    />)
    expect(markup).toContain('Skipped 2 oversized: pnpm-lock.yaml, dist/bundle.js')
    expect(markup).not.toContain('Diff truncated')
  })

  it('summarizes branch, worktree, changes, PR, checks, and review', () => {
    expect(repositorySummary(repository, t)).toEqual([
      'feature/status', 'Worktree', 'Modified', 'PR #12', 'Checks passing', 'Approved',
    ])
  })

  it('renders nothing outside Claude-owned sessions', () => {
    const markup = renderToStaticMarkup(<ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(false)}
      useClaudeProjection={hook({ ...projection, owned: false })}
      t={t}
      openDiff={vi.fn()}
    />)
    expect(markup).toBe('')
  })

  it('suppresses the repository bar on blank sessions', () => {
    const markup = renderToStaticMarkup(<ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(true)}
      useClaudeProjection={hook(projection)}
      t={t}
      openDiff={vi.fn()}
    />)
    expect(markup).toBe('')
  })

  it('renders a composer-width static bar with only a diff button', () => {
    const statusMarkup = renderToStaticMarkup(<ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(false)}
      useClaudeProjection={hook(projection)}
      t={t}
      openDiff={vi.fn()}
    />)
    expect(statusMarkup).toContain('feature/status')
    expect(statusMarkup).toContain('#12')
    expect(statusMarkup).toContain('<svg')
    expect(statusMarkup).toContain('viewBox="0 0 16 16"')
    expect(statusMarkup).toContain('<circle cx="12" cy="13" r="1.6"></circle>')
    expect(statusMarkup).not.toContain('transform="translate(-2 0)"')
    expect(statusMarkup).not.toContain('⑂')
    expect(statusMarkup).toContain('+2')
    expect(statusMarkup).toContain('−1')
    // Lines up with the Host's todo dock: the composer's side clearance plus
    // four dock insets, read from the live properties.
    expect(statusMarkup).toContain('width:calc(100% - 2 * var(--dsh-composer-side-clearance, 16px) - 4 * var(--dsh-composer-dock-inset, 8px))')
    // Desktop 2.0 renamed this and made the composer card resizable; the bar
    // has to read the live property or it freezes at the fallback width.
    expect(statusMarkup).toContain('max-width:calc(var(--dsh-composer-card-max-width, 782px) - 4 * var(--dsh-composer-dock-inset, 8px))')
    expect(statusMarkup).toContain('premier-store-os')
    expect(statusMarkup).not.toContain('Mercaso/premier-store-os</span>')
    expect(statusMarkup).toContain('margin:0 auto')
    expect(statusMarkup).not.toContain('max-width:524px')
    // The diff button, the merge menu and the send-later form's submit; the
    // line that opens the panel lives under the composer (ClaudeRepositoryLine).
    expect(statusMarkup.match(/<button/g)).toHaveLength(3)
    expect(statusMarkup).toContain('aria-label="View working tree diff"')
    expect(statusMarkup).toContain('aria-label="Open merge options"')
    expect(statusMarkup).toContain('>Merge<')
    // Checks/review are icon-only with the label in the tooltip and accessible name, so the bar never ellipsizes them.
    expect(statusMarkup).toContain('role="img" aria-label="Checks passing"')
    expect(statusMarkup).toContain('role="img" aria-label="Approved"')
    expect(statusMarkup).not.toContain('>Checks passing<')
    expect(statusMarkup).not.toContain('>Approved<')
    expect(statusMarkup).toContain('href="https://github.com/Mercaso/premier-store-os/pull/12"')
    expect(statusMarkup).toContain('target="_blank"')
    expect(statusMarkup).toContain('rel="noopener noreferrer"')
  })

  it('keeps rate limit chatter out of the status bar', () => {
    const markup = renderToStaticMarkup(<ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(false)}
      useClaudeProjection={hook({
        ...projection,
        activities: [{ turn: 1, step: 1, ordinal: 0, kind: 'status', title: 'Claude rate limit is blocking requests' } as never],
      })}
      t={t}
      openDiff={vi.fn()}
    />)
    // Quota now lives in the settings page's plan usage card.
    expect(markup).not.toContain('repositoryRateLimited')
    expect(markup).not.toContain('Rate limited')
  })

  it('keeps the diff entry visible while commits are waiting to be pushed', () => {
    const render = (overrides: Partial<typeof repository>): string => renderToStaticMarkup(<ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(false)}
      useClaudeProjection={hook({ ...projection, repository: { ...repository, ...overrides } })}
      t={t}
      openDiff={vi.fn()}
    />)
    const committed = render({ dirty: false, ahead: 2, diff: { additions: 0, deletions: 0, files: 0, truncated: false } })
    expect(committed).toContain('↑2')
    expect(committed).toContain('aria-label="View working tree diff"')
    expect(committed).not.toContain('+0')
    const pushed = render({ dirty: false, ahead: 0, diff: { additions: 0, deletions: 0, files: 0, truncated: false } })
    expect(pushed).not.toContain('↑')
    expect(pushed).not.toContain('aria-label="View working tree diff"')
    const dirtyAndAhead = render({ ahead: 2 })
    expect(dirtyAndAhead).toContain('+2')
    expect(dirtyAndAhead).toContain('↑2')
  })

  it('renders a merged PR as a purple terminal state instead of active checks', () => {
    const mergedRepository = {
      ...repository,
      pullRequest: {
        ...repository.pullRequest,
        state: 'merged' as const,
        mergedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      },
    }
    expect(repositorySummary(mergedRepository, t)).toEqual([
      'feature/status', 'Worktree', 'Modified', 'PR #12', 'Merged',
    ])
    const statusMarkup = renderToStaticMarkup(<ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(false)}
      useClaudeProjection={hook({ ...projection, repository: mergedRepository })}
      t={t}
      openDiff={vi.fn()}
    />)
    expect(statusMarkup).toContain('Merged')
    expect(statusMarkup).not.toContain('Merged into')
    expect(statusMarkup).toContain('>Clean up<')
    expect(statusMarkup).toContain('2h ago')
    expect(statusMarkup).toContain('#a78bfa')
    expect(statusMarkup).toContain('color-mix(in srgb, #a78bfa 35%, transparent)')
    expect(statusMarkup).not.toContain('Checks passing')
    expect(statusMarkup).not.toContain('Approved')
    expect(statusMarkup).toContain('<circle cx="12" cy="8" r="1.6"></circle>')

    const hoverMarkup = renderToStaticMarkup(<PullRequestHoverCard repository={mergedRepository} t={t} />)
    expect(hoverMarkup).toContain('Merged')
    expect(hoverMarkup).toContain('#12 → master')
    expect(hoverMarkup).toContain('color-mix(in srgb, #a78bfa 18%')
  })

  it('renders the Claude-style PR hover content', () => {
    const hoverMarkup = renderToStaticMarkup(<PullRequestHoverCard repository={repository} t={t} />)
    expect(hoverMarkup).toContain('role="tooltip"')
    expect(hoverMarkup).toContain('premier-store-os #12 → master')
    expect(hoverMarkup).not.toContain('Mercaso/premier-store-os #12')
    expect(hoverMarkup).toContain('Repository status')
    expect(hoverMarkup).toContain('href="https://github.com/Mercaso/premier-store-os/pull/12"')
    expect(hoverMarkup).toContain('target="_blank"')
    expect(hoverMarkup).toContain('pointer-events:auto')
    expect(hoverMarkup).toContain('norman-else')
    expect(hoverMarkup).toContain('+2')
    expect(hoverMarkup).toContain('−1')
    expect(hoverMarkup).toContain('1 files')
  })

  it('parses and renders a file-grouped themed diff panel', () => {
    const rows = numberDiffLines([
      '@@ -10,2 +10,2 @@', ' old', '-removed', '+added',
      '@@ -20,1 +20,1 @@', ' later',
    ])
    expect(rows).toEqual([
      { line: '', kind: 'collapsed', gap: { oldStart: 1, newStart: 1, count: 9, position: 'top' } },
      { line: '@@ -10,2 +10,2 @@', kind: 'hunk' },
      { line: ' old', kind: 'context', oldLine: 10, newLine: 10 },
      { line: '-removed', kind: 'delete', oldLine: 11 },
      { line: '+added', kind: 'add', newLine: 11 },
      { line: '', kind: 'collapsed', gap: { oldStart: 12, newStart: 12, count: 8, position: 'middle' } },
      { line: '@@ -20,1 +20,1 @@', kind: 'hunk' },
      { line: ' later', kind: 'context', oldLine: 20, newLine: 20 },
      { line: '', kind: 'collapsed', gap: { oldStart: 21, newStart: 21, position: 'bottom' } },
    ])
    // New files have nothing unmodified to expand.
    expect(numberDiffLines(['@@ -0,0 +1,2 @@', '+a', '+b']).filter(row => row.kind === 'collapsed')).toEqual([])
    // Revealed lines grow the gap edges; the tail gap closes once the file length is known.
    const revealed = new Map([[12, 'x'], [13, 'y'], [19, 'z'], [21, 'tail']])
    const expanded = expandDiffRows(rows, revealed, 21)
    expect(expanded.slice(5, 9)).toEqual([
      { line: ' x', kind: 'context', oldLine: 12, newLine: 12 },
      { line: ' y', kind: 'context', oldLine: 13, newLine: 13 },
      { line: '', kind: 'collapsed', gap: { oldStart: 14, newStart: 14, count: 5, position: 'middle' } },
      { line: ' z', kind: 'context', oldLine: 19, newLine: 19 },
    ])
    expect(expanded.at(-1)).toEqual({ line: ' tail', kind: 'context', oldLine: 21, newLine: 21 })
    expect(expanded.filter(row => row.gap?.position === 'bottom')).toEqual([])
    // Dragging across mixed rows keeps only the side the drag started on.
    const anchors = [{ line: 10, side: 'new' as const }, { line: 11, side: 'old' as const }, { line: 11, side: 'new' as const }, undefined]
    expect(rangeCommentAnchor(anchors, 2, 0)).toEqual({ line: 11, side: 'new', startLine: 10 })
    expect(rangeCommentAnchor(anchors, 1, 1)).toEqual({ line: 11, side: 'old' })
    expect(rangeCommentAnchor(anchors, 3, 0)).toBeUndefined()
    expect(parseUnifiedDiff(repository.diff.patch)).toEqual([{
      path: 'src/file.ts',
      additions: 2,
      deletions: 1,
      lines: ['@@ -1,2 +1,3 @@', '-old', '+new', '+more', ' context', ''],
    }])
    const panelMarkup = renderToStaticMarkup(<ClaudeDiffPanel
      useClaudeProjection={hook(projection)}
      t={t}
      sessionId="session"
      closeDetails={vi.fn()}
    />)
    // The branch is the title; there is no breadcrumb level after it.
    expect(panelMarkup).not.toContain('Working tree changes')
    expect(panelMarkup).not.toContain('›')
    expect(panelMarkup).toContain('feature/status')
    expect(panelMarkup).toContain('Commit')
    expect(panelMarkup).toContain('aria-label="diffCommitMenu"')
    // The header names the file; its directory rides in the hover tooltip.
    expect(panelMarkup).toContain('>file.ts<')
    expect(panelMarkup).toContain('aria-label="src/file.ts"')
    expect(panelMarkup).toContain('+2')
    expect(panelMarkup).toContain('−1')
    expect(panelMarkup).toContain('aria-expanded="true"')
    expect(panelMarkup).toContain('class="dshClaudeDetailsCard"')
    expect(panelMarkup).toContain('.dshClaudeDetailsCard {\n  box-sizing: border-box;\n  width: calc(100% - 16px);\n  height: calc(100% - 16px);\n  margin: 8px;')
    expect(panelMarkup).toContain('height:49px')
    expect(panelMarkup).toContain('box-sizing:border-box')
    expect(panelMarkup).toContain('border-radius:12px')
    expect(panelMarkup).not.toContain('github.com/Mercaso/premier-store-os/pull/12')
  })

  it('strips the menu ellipsis from dialog titles', () => {
    const copyT = ((key: string) => ({ diffCommitPush: 'Commit & Push…', diffCreatePr: 'Create PR…', diffCommit: 'Commit', diffPush: 'Push' }[key] ?? key)) as never
    expect(actionLabel('commit-push', copyT)).toBe('Commit & Push')
    expect(actionLabel('create-pr', copyT)).toBe('Create PR')
    expect(actionLabel('commit', copyT)).toBe('Commit')
    expect(actionLabel('push', copyT)).toBe('Push')
  })

  it('gates commit actions on the session repository state', () => {
    expect(repositoryActionAvailability(repository)).toEqual({
      'commit': true,
      'commit-push': true,
      'push': false,
      'create-pr': false,
      'merge-pr': true,
      'update-branch': false,
    })
    expect(repositoryActionAvailability({
      ...repository,
      pullRequest: { ...repository.pullRequest, state: 'merged' as const },
    })).toEqual({ 'commit': true, 'commit-push': true, 'push': false, 'create-pr': true, 'merge-pr': false, 'update-branch': false })
    const { pullRequest: _pullRequest, remote: _remote, ...localOnly } = repository
    expect(repositoryActionAvailability(localOnly)).toEqual({
      'commit': true,
      'commit-push': false,
      'push': false,
      'create-pr': false,
      'merge-pr': false,
      'update-branch': false,
    })
    const none = { 'commit': false, 'commit-push': false, 'push': false, 'create-pr': false, 'merge-pr': false, 'update-branch': false }
    expect(repositoryActionAvailability({ ...repository, dirty: false })).toEqual({ ...none, 'merge-pr': true })
    expect(repositoryActionAvailability({ ...repository, detached: true })).toEqual(none)
    expect(repositoryActionAvailability(undefined)).toEqual(none)
  })

  it('enables Push for unpushed commits even with a clean working tree', () => {
    const committed = { ...repository, dirty: false, pullRequest: { ...repository.pullRequest, state: 'merged' as const } }
    expect(repositoryActionAvailability({ ...committed, ahead: 2 })).toEqual({
      'commit': false,
      'commit-push': false,
      'push': true,
      'create-pr': true,
      'merge-pr': false,
      'update-branch': false,
    })
    const { ahead: _ahead, ...neverPushed } = { ...committed, upstream: false }
    expect(repositoryActionAvailability(neverPushed)).toMatchObject({
      'push': true,
      'create-pr': true,
    })
    expect(repositoryActionAvailability({ ...repository, ahead: 2 })).toMatchObject({ 'push': true, 'create-pr': false })
    expect(repositoryActionAvailability({ ...repository, dirty: false, baseBehind: 2 })).toMatchObject({ 'update-branch': true })
    expect(repositoryActionAvailability({ ...repository, baseBehind: 2 })).toMatchObject({ 'update-branch': false })
  })

  it('disables the Commit button when the working tree has nothing to commit', () => {
    const renderPanel = (dirty: boolean): string => renderToStaticMarkup(<ClaudeDiffPanel
      useClaudeProjection={hook({ ...projection, repository: { ...repository, dirty } })}
      t={t}
      sessionId="session"
      closeDetails={vi.fn()}
    />)
    const cleanMarkup = renderPanel(false)
    expect(cleanMarkup).toMatch(/<button[^>]*disabled[^>]*>diffCommit<\/button>/u)
    expect(cleanMarkup).toMatch(/<button[^>]*disabled[^>]*aria-label="diffCommitMenu"/u)
    const dirtyMarkup = renderPanel(true)
    expect(dirtyMarkup).not.toMatch(/<button[^>]*disabled[^>]*>diffCommit<\/button>/u)
    expect(dirtyMarkup).not.toMatch(/<button[^>]*disabled[^>]*aria-label="diffCommitMenu"/u)
  })

  it('renders matching interactive icon buttons for maximize and close', () => {
    const markup = renderToStaticMarkup(<ClaudeDiffPanel
      useClaudeProjection={hook(projection)}
      t={t}
      sessionId="session"
      closeDetails={vi.fn()}
    />)
    // The Host's sidebar chrome owns fullscreen; the panel draws no maximize of its own.
    expect(markup).not.toContain('diffMaximize')
    expect(markup).toMatch(/class="dshClaudePanelIconButton" aria-label="Close diff panel"[^>]*><svg\b/u)
    expect(markup).not.toContain('>×</button>')
    expect(styles.panelIconButtonCss).toContain('width: 26px')
    expect(styles.panelIconButtonCss).toContain('height: 26px')
    expect(styles.panelIconButtonCss).toContain(':hover')
    expect(styles.panelIconButtonCss).toContain(':active')
    expect(styles.panelIconButtonCss).toContain(':focus-visible')
  })

  it('renders the Commit menu trigger with a vector chevron', () => {
    const markup = renderToStaticMarkup(<ClaudeDiffPanel
      useClaudeProjection={hook(projection)}
      t={t}
      sessionId="session"
      closeDetails={vi.fn()}
    />)

    expect(markup).toMatch(/aria-label="diffCommitMenu"[^>]*><svg\b/u)
    expect(markup).not.toMatch(/aria-label="diffCommitMenu"[^>]*>⌄<\/button>/u)
  })

  it('paints a linked bar opaque, since the dock sits over the transcript', () => {
    // The bars float over the end of the conversation; a transparent linked
    // bar let the last line of prose show through it.
    expect(styles.repositoryBarLinked).not.toHaveProperty('background')
    expect(styles.repositoryBar).toMatchObject({ background: 'var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1))' })
  })

  it('lets the repository name take its natural width and only ellipsizes when the bar runs out of room', () => {
    // No fixed cap: a long service name should read whole while there is
    // room, shrink before the controls do, and carry its full name in a tooltip.
    expect(styles.repositoryRemote).not.toHaveProperty('maxWidth')
    expect(styles.repositoryRemote).toMatchObject({ minWidth: 0, flex: '0 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })
    const markup = renderToStaticMarkup(<ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(false)}
      useClaudeProjection={hook({ ...projection, repository: { ...repository, remote: 'Mercaso/mercaso-backend-payment-gateway' } })}
      t={t}
      openDiff={vi.fn()}
    />)
    expect(markup).toContain('>mercaso-backend-payment-gateway</span>')
  })

  it('keeps the repository action form within the DSH modal content column', () => {
    expect(styles.diffModalBody).toMatchObject({
      width: '100%',
      minWidth: 0,
      boxSizing: 'border-box',
    })
    expect(styles.diffModalMetaText).toMatchObject({
      minWidth: 0,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    })
    expect(styles.diffModalFile).toMatchObject({ minWidth: 0 })
    expect(styles.diffModalFilePath).toMatchObject({
      minWidth: 0,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    })
    expect(styles.diffModalFileState).toMatchObject({ flex: 'none' })
  })

  it('replays the action banner when the same outcome is reported twice', () => {
    // The id is the Toast's key: reuse it and the second commit of the same
    // message would report into a banner that is already fading out.
    const first = nextActionToast(undefined, 'Created commit abc12345')
    const again = nextActionToast(first, 'Created commit abc12345')
    expect(again.text).toBe(first.text)
    expect(again.id).not.toBe(first.id)
  })

  it('keeps the repository action modal wide but with compact text and round-input-safe focus styling', () => {
    const modalCss = Reflect.get(styles, 'diffModalCss') as string | undefined
    const modalButton = Reflect.get(styles, 'diffModalButton') as Record<string, unknown> | undefined
    const markup = renderToStaticMarkup(<ClaudeDiffPanel
      useClaudeProjection={hook(projection)}
      t={t}
      sessionId="session"
      closeDetails={vi.fn()}
    />)

    expect(markup).toContain('data-dsh-claude-repository-modal-styles="true"')
    expect(modalCss).toContain('width: min(760px, calc(100vw - 48px))')
    expect(modalCss).toContain('max-height: min(680px, calc(100vh - 48px))')
    expect(modalCss).not.toMatch(/[^-]height: min\(680px/u)
    expect(modalCss).toContain('box-sizing: border-box')
    expect(modalCss).toContain('overflow-y: auto')
    expect(modalCss).toMatch(/> div:first-child \{\s*position: sticky;\s*top: 0;/u)
    expect(modalCss).toContain('font-size: 16px')
    expect(modalCss).toContain('font-size: 13px')
    // The inset focus box is for rectangular fields; a radio would show it as a square around a circle.
    expect(modalCss).toContain("input:not([type='checkbox'], [type='radio']):focus")
    expect(modalCss).toContain("input:is([type='checkbox'], [type='radio'])")
    expect(styles.diffModalMeta).toMatchObject({ fontSize: 13, lineHeight: '20px' })
    expect(styles.diffModalFile).toMatchObject({ fontSize: 12, lineHeight: '18px' })
    expect(styles.diffModalField).toMatchObject({ fontSize: 12, lineHeight: '18px' })
    expect(styles.diffModalCheckbox).toMatchObject({ fontSize: 13, lineHeight: '20px' })
    expect(styles.diffModalTextarea).toMatchObject({ minHeight: 120, fontSize: 13, lineHeight: '20px' })
    expect(styles.diffModalStatus).toMatchObject({ fontSize: 13, lineHeight: '20px' })
    // The footer buttons are the plugin's own button at the plugin's own size:
    // pinning the metrics together is what stops the modal drifting larger again.
    expect(modalButton).toMatchObject({ minHeight: styles.button.minHeight, fontSize: styles.button.fontSize, lineHeight: '20px' })
  })
})

describe('pull request merge control', () => {
  it('offers merge only for open non-draft pull requests', () => {
    const render = (pullRequest: (typeof repository.pullRequest) | undefined): string => renderToStaticMarkup(<ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(false)}
      useClaudeProjection={hook({ ...projection, repository: { ...repository, pullRequest } as never })}
      t={t}
      openDiff={vi.fn()}
    />)
    expect(render(repository.pullRequest)).toContain('aria-label="Open merge options"')
    expect(render({ ...repository.pullRequest, draft: true })).not.toContain('aria-label="Open merge options"')
    expect(render({ ...repository.pullRequest, state: 'merged' as never })).not.toContain('aria-label="Open merge options"')
    expect(render(undefined)).not.toContain('aria-label="Open merge options"')
  })
})

describe('conflict control', () => {
  const render = (overrides: Partial<typeof repository>): string => renderToStaticMarkup(<ClaudeRepositoryStatus
    sessionId="session"
    useSessions={sessionsHook(false)}
    useClaudeProjection={hook({ ...projection, repository: { ...repository, ...overrides } as never })}
    t={t}
    openDiff={vi.fn()}
    submitPrompt={vi.fn()}
  />)

  it('surfaces a stopped operation on the bar for as long as git holds it', () => {
    const stopped = render({ detached: true, branch: 'feature/status', operation: 'rebase', conflicts: ['src/a.ts', 'src/b.ts'] })
    expect(stopped).toContain('Rebase: 2 conflict(s)')
    // The branch, not `Detached HEAD`: the rebase still knows where it parked.
    expect(stopped).toContain('feature/status')
    expect(stopped).not.toContain('Detached HEAD')
    // Staged resolutions leave the operation waiting with nothing conflicted.
    expect(render({ detached: true, operation: 'rebase' })).toContain('Continue Rebase')
    expect(render({})).not.toContain('Continue Rebase')
  })

  it('refuses every commit action while paths are unmerged', () => {
    const none = {
      'commit': false, 'commit-push': false, 'push': false, 'create-pr': false, 'merge-pr': false, 'update-branch': false,
    }
    // A conflicted merge keeps HEAD attached and reads as dirty, so only the
    // unmerged paths keep the panel from offering a commit git would refuse.
    expect(repositoryActionAvailability({ ...repository, conflicts: ['src/a.ts'] })).toEqual(none)
    expect(repositoryActionAvailability({ ...repository, conflicts: [] })).toMatchObject({ 'commit': true })
  })
})

describe('update branch control', () => {
  const clean = { ...repository, dirty: false, baseBehind: 2 }

  it('shows the trigger only on a clean branch behind its base', () => {
    expect(updateBranchMounted(clean, false)).toBe(true)
    expect(updateBranchMounted({ ...clean, baseBehind: 0 }, false)).toBe(false)
    expect(updateBranchMounted(repository as never, false)).toBe(false)
  })

  it('keeps the dialog mounted through the conflicted rebase it produces', () => {
    // A conflicted rebase leaves the tree dirty on a detached HEAD.
    expect(updateBranchMounted({ ...clean, dirty: true, detached: true }, false)).toBe(false)
    expect(updateBranchMounted({ ...clean, dirty: true, detached: true }, true)).toBe(true)
  })
})

describe('pull request feedback controls', () => {
  const render = (overrides: Partial<typeof repository>): string => renderToStaticMarkup(<ClaudeRepositoryStatus
    sessionId="session"
    useSessions={sessionsHook(false)}
    useClaudeProjection={hook({ ...projection, repository: { ...repository, ...overrides } as never })}
    t={t}
    openDiff={vi.fn()}
    submitPrompt={vi.fn()}
  />)

  it('tells Claude how to finish a conflicted rebase versus a conflicted merge', () => {
    expect(composeConflictsPrompt(['src/a.ts'], 'rebase', 'master')).toContain('git rebase --continue')
    expect(composeConflictsPrompt(['src/a.ts'], 'rebase', 'master')).toContain('--force-with-lease')
    expect(composeConflictsPrompt(['src/a.ts'], 'merge', 'master')).toContain('origin/master')
    expect(composeConflictsPrompt(['src/a.ts'], 'merge', 'master')).toContain('git merge --continue')
    // The bar reaches operations nobody started from the update dialog, so the
    // base branch is not always known and must not be invented.
    const orphan = composeConflictsPrompt(['src/a.ts'], 'cherry-pick')
    expect(orphan).toContain('git cherry-pick --continue')
    expect(orphan).not.toContain('origin/')
    expect(orphan).not.toContain('--force-with-lease')
  })

  it('offers Update branch only for clean checkouts behind the base', () => {
    const behind = render({ dirty: false, baseBehind: 2 })
    expect(behind).toContain('Update branch')
    expect(behind).toContain('↓2')
    expect(render({ dirty: true, baseBehind: 2 })).not.toContain('Update branch')
    expect(render({ dirty: false })).not.toContain('Update branch')
  })

  it('offers the auto-fix watcher only when a prompt can be submitted for an open PR', () => {
    const markup = render({})
    expect(markup).toContain('role="switch"')
    expect(markup).toContain('aria-checked="false" aria-label="Auto fix"')
    // Its look, including the suppressed native outline, is the stylesheet's.
    expect(markup).toContain(`class="${styles.repositoryAutoFixClass}"`)
    expect(styles.repositoryAutoFixCss).toContain('outline: none')
    expect(render({ pullRequest: { ...repository.pullRequest, state: 'merged' as const } })).not.toContain('aria-label="Auto fix"')
    const withoutSubmit = renderToStaticMarkup(<ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(false)}
      useClaudeProjection={hook(projection)}
      t={t}
      openDiff={vi.fn()}
    />)
    expect(withoutSubmit).not.toContain('aria-label="Auto fix"')
  })

  it('turns failing checks into a details trigger', () => {
    const failing = render({ pullRequest: { ...repository.pullRequest, checks: 'failing' as const } })
    expect(failing).toContain('aria-label="Show failing checks"')
    expect(render({})).not.toContain('aria-label="Show failing checks"')
  })
})

describe('linked repositories view', () => {
  const extraRepo1 = {
    ...repository,
    root: '/extra1',
    branch: 'fix/1',
    pullRequest: {
      ...repository.pullRequest,
      number: 101,
      title: 'Fix 1',
      url: 'https://github.com/Mercaso/premier-store-os/pull/101',
    },
  }
  const extraRepo2 = {
    ...repository,
    root: '/extra2',
    branch: 'fix/2',
    pullRequest: {
      ...repository.pullRequest,
      number: 102,
      title: 'Fix 2',
      url: 'https://github.com/Mercaso/premier-store-os/pull/102',
    },
  }

  // The Host mounts both: the panel in the dock above the composer, the line
  // in the statistics row under it.
  const render = (value: ClaudeClientProjection, extra: { compact?: boolean } = {}): string => renderToStaticMarkup(<>
    <ClaudeRepositoryStatus
      sessionId="session"
      useSessions={sessionsHook(false)}
      useClaudeProjection={hook(value)}
      t={t}
      openDiff={vi.fn()}
      submitPrompt={vi.fn()}
    />
    <ClaudeRepositoryLine sessionId="session" useSessions={sessionsHook(false)} useClaudeProjection={hook(value)} t={t} {...extra} />
  </>)

  it('is one closed line by default: the session, a chip per other checkout, no rows', () => {
    applyLinkedRepositoriesMode('auto')
    const markup = render({ ...projection, repositories: [extraRepo1, extraRepo2] })
    expect(markup).toContain('data-dsh-claude-dock="closed"')
    expect(markup).toContain('class="dshClaudeDockLine"')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('>#101</span>')
    expect(markup).toContain('>#102</span>')
    // Closed: neither the session's own row nor any other checkout's.
    expect(markup).not.toContain('class="dshClaudeDockPanel"')
    expect(markup).not.toContain('data-dsh-claude-linked-repository="')
  })

  it('is the same single line for a session with no other checkouts', () => {
    applyLinkedRepositoriesMode('auto')
    const markup = render(projection)
    expect(markup).toContain('data-dsh-claude-dock="closed"')
    expect(markup).not.toContain('class="dshClaudeDockPanel"')
  })

  it('opens into sections holding every row in full', () => {
    applyLinkedRepositoriesMode('expanded')
    const markup = render({ ...projection, repositories: [extraRepo1, extraRepo2] })
    expect(markup).toContain('data-dsh-claude-dock="open"')
    expect(markup).toContain('This session')
    expect(markup).toContain('Other checkouts')
    expect(markup).toContain('data-dsh-claude-linked-repository="/extra1"')
    expect(markup).toContain('data-dsh-claude-linked-repository="/extra2"')
  })

  it('draws the opened panel as one card whose rows carry no edges of their own', () => {
    applyLinkedRepositoriesMode('expanded')
    const mergedRepo = { ...extraRepo2, pullRequest: { ...extraRepo2.pullRequest, state: 'merged' as const } }
    const markup = render({ ...projection, repositories: [extraRepo1, mergedRepo] })
    // The rows' own borders, shadows and margins are cancelled by the panel's rule.
    // Inside a <style> tag in static markup, so `>` arrives escaped.
    expect(markup).toContain('.dshClaudeDockPanel &gt; div:not(.dshClaudeDockSection)')
    expect(markup).toContain('border: 0 !important')
    expect(markup).toContain('box-shadow: none !important')
    expect(markup.match(/class="dshClaudeDockSection"/g)).toHaveLength(3)
    // A merged row is marked so the card can tint it without an edge.
    expect(markup.match(/data-dsh-claude-merged=""/g)).toHaveLength(1)
  })

  it('folds chips past the limit into a count, sooner on a narrow screen', () => {
    applyLinkedRepositoriesMode('auto')
    const many = [1, 2, 3, 4, 5, 6].map(index => ({ ...extraRepo1, root: `/extra${index}`, pullRequest: { ...extraRepo1.pullRequest, number: 100 + index } }))
    const wide = render({ ...projection, repositories: many })
    expect(wide).toContain('>#104</span>')
    expect(wide).not.toContain('>#105</span>')
    expect(wide).toContain('>+2</span>')
    const narrow = render({ ...projection, repositories: many }, { compact: true })
    // One chip on a phone: two were cut to "#…" there.
    expect(narrow).toContain('>#101</span>')
    expect(narrow).not.toContain('>#102</span>')
    expect(narrow).toContain('>+5</span>')
  })

  it('folds merged checkouts into one row and one chip until the row is opened', () => {
    const merged = [1, 2, 3].map(index => ({ ...extraRepo1, root: `/merged${index}`, pullRequest: { ...extraRepo1.pullRequest, number: 200 + index, state: 'merged' as const } }))
    applyLinkedRepositoriesMode('expanded')
    const open = render({ ...projection, repositories: [extraRepo1, ...merged] })
    expect(open).toContain('data-dsh-claude-merged-fold="closed"')
    expect(open).toContain('data-dsh-claude-linked-repository="/extra1"')
    expect(open).not.toContain('data-dsh-claude-linked-repository="/merged1"')
    // The line counts them instead of spending a chip on each.
    expect(open).toContain('data-dsh-claude-merged-count=""')
    expect(open).not.toContain('>#201</span>')
    // A single merged checkout is not worth a fold.
    const single = render({ ...projection, repositories: [merged[0]!] })
    expect(single).not.toContain('data-dsh-claude-merged-fold')
    expect(single).toContain('data-dsh-claude-linked-repository="/merged1"')
  })

  it('shows the loop countdown on the line, and the dock for a loop with no repository', () => {
    applyLinkedRepositoriesMode('auto')
    const loop = { jobs: [{ id: 'c1', prompt: 'A test loop.', recurring: true, human: 'Every 3 minutes' }] }
    expect(render({ ...projection, loop })).toContain('data-dsh-claude-loop-countdown')
    expect(render(projection)).not.toContain('data-dsh-claude-loop-countdown')
    const { repository: _repository, ...bare } = projection
    expect(render({ ...bare, loop })).toContain('data-dsh-claude-dock="closed"')
    expect(render(bare)).toBe('')
  })

  it('leaves other checkouts out when the setting hides them', () => {
    applyLinkedRepositoriesMode('hidden')
    const markup = render({ ...projection, repositories: [extraRepo1, extraRepo2] })
    expect(markup).toContain('class="dshClaudeDockLine"')
    expect(markup).not.toContain('>#101</span>')
    expect(markup).not.toContain('/extra1')
  })

  it('draws no line at all when the git bar is off', () => {
    applyLinkedRepositoriesMode('off')
    expect(render({ ...projection, repositories: [extraRepo1, extraRepo2] })).not.toContain('dshClaudeDockLine')
    applyLinkedRepositoriesMode('auto')
    expect(render({ ...projection, repositories: [extraRepo1, extraRepo2] })).toContain('class="dshClaudeDockLine"')
  })

  it('collapses to one line of plain text under the composer, and a click opens the panel above it', () => {
    applyLinkedRepositoriesMode('auto')
    // Claude Code's status line is dim text: the line draws no card.
    expect(styles.dockLine.border).toBe(0)
    expect(styles.dockLine.background).toBe('transparent')
    expect(styles.dockLine.boxShadow).toBe('none')
    expect(styles.dockLine.whiteSpace).toBe('nowrap')
    expect(Number(styles.dockLine.height)).toBeLessThanOrEqual(24)
    expect(styles.dockLine).not.toHaveProperty('backdropFilter')
    expect(styles.dockChip).not.toHaveProperty('background')
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const value = { ...projection, repositories: [extraRepo1] }
    act(() => {
      root.render(<>
        <div data-test-dock="">
          <ClaudeRepositoryStatus sessionId="session" useSessions={sessionsHook(false)} useClaudeProjection={hook(value)} t={t} openDiff={vi.fn()} />
        </div>
        <div data-test-composer-dock="">
          <ClaudeRepositoryLine sessionId="session" useSessions={sessionsHook(false)} useClaudeProjection={hook(value)} t={t} compact={false} />
        </div>
      </>)
    })
    const dock = container.querySelector('[data-test-dock]')!
    const row = container.querySelector('[data-test-composer-dock]')!
    // Closed: the dock above the composer is empty, the row holds one button.
    expect(dock.childElementCount).toBe(0)
    expect(row.childElementCount).toBe(1)
    const line = row.querySelector<HTMLButtonElement>('button.dshClaudeDockLine')!
    expect(line.getAttribute('aria-expanded')).toBe('false')
    expect(line.style.height).toBe('22px')
    expect(line.style.borderStyle === '' || line.style.borderStyle === 'none').toBe(true)
    expect(line.style.backgroundColor === '' || line.style.backgroundColor === 'transparent').toBe(true)
    const own = line.querySelector('[data-dsh-claude-own-line]')!.textContent
    expect(own).toContain('premier-store-os')
    expect(own).toContain('feature/status')
    expect(own).toContain('+2')
    expect(own).toContain('−1')
    expect(line.querySelectorAll('button')).toHaveLength(0)
    act(() => { line.click() })
    expect(line.getAttribute('aria-expanded')).toBe('true')
    const panel = dock.querySelector('.dshClaudeDockPanel')
    expect(panel).not.toBeNull()
    expect(panel!.querySelector('[data-dsh-claude-own-repository]')).not.toBeNull()
    expect(panel!.querySelector('[data-dsh-claude-linked-repository="/extra1"]')).not.toBeNull()
    // This session, other checkouts, send later.
    expect(panel!.querySelectorAll('.dshClaudeDockSection')).toHaveLength(3)
    act(() => { line.click() })
    expect(dock.childElementCount).toBe(0)
    act(() => { root.unmount() })
    container.remove()
  })

  it('reduces a checkout to one colour, with what needs attention first', () => {
    const ready = { status: 'ready' as const, cwd: '/r', root: '/r', branch: 'b', detached: false, worktree: false, dirty: false }
    const pullRequest = { number: 1, title: 't', url: 'https://github.com/o/r/pull/1', state: 'open' as const, draft: false, review: 'none' as const, checks: 'passing' as const }
    expect(repositoryTone(ready)).toBe('neutral')
    expect(repositoryTone({ ...ready, dirty: true })).toBe('warning')
    expect(repositoryTone({ ...ready, pullRequest })).toBe('success')
    expect(repositoryTone({ ...ready, pullRequest: { ...pullRequest, checks: 'pending' } })).toBe('warning')
    expect(repositoryTone({ ...ready, pullRequest: { ...pullRequest, checks: 'failing' } })).toBe('error')
    expect(repositoryTone({ ...ready, pullRequest, conflicts: ['a.ts'] })).toBe('error')
    expect(repositoryTone({ ...ready, dirty: true, pullRequest: { ...pullRequest, state: 'merged' } })).toBe('merged')
    expect(repositoryTone({ status: 'unavailable', cwd: '/r' })).toBe('neutral')
  })
})
