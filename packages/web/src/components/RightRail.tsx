import { t } from '../i18n';
import { IconDesktop, IconFiles, IconOverview, IconTerminal, IconTrace, IconWorktree } from './icons';

interface Props {
  onOverview?: () => void;
  overviewBusy?: boolean;
  overviewNeeds?: number;
  onFiles: () => void;
  onTerminal: () => void;
  onGit?: () => void;
  onTrace?: () => void;
  onDesktop?: () => void;
}

/**
 * Slim Alma-style vertical tool rail along the desktop right edge: keeps thread overview,
 * folder browser, terminal, Git, trace and remote desktop together in one always-ready rail.
 */
export function RightRail({ onOverview, overviewBusy, overviewNeeds = 0, onFiles, onTerminal, onGit, onTrace, onDesktop }: Props) {
  const needs = overviewNeeds > 0;
  return (
    <aside className="right-rail" aria-label={t('overview.label')}>
      {onOverview && (
        <button
          type="button"
          className={`right-rail-btn right-rail-overview${needs ? ' attention' : ''}`}
          aria-label={t('overview.label')}
          aria-busy={overviewBusy}
          title={needs ? t('overview.needsYou', overviewNeeds) : t('overview.label')}
          onClick={onOverview}
        >
          <IconOverview size={15} />
          {needs && <span className="right-rail-badge">{overviewNeeds}</span>}
        </button>
      )}
      <button type="button" className="right-rail-btn" aria-label={t('files.browse')} title={t('files.browse')} onClick={onFiles}>
        <IconFiles size={15} />
      </button>
      <button type="button" className="right-rail-btn" aria-label={t('actions.terminal')} title={t('actions.terminal')} onClick={onTerminal}>
        <IconTerminal size={15} />
      </button>
      {onGit && (
        <button type="button" className="right-rail-btn" aria-label={t('git.label')} title={t('git.label')} onClick={onGit}>
          <IconWorktree size={15} />
        </button>
      )}
      {onTrace && (
        <button type="button" className="right-rail-btn" aria-label={t('trace.openTrace')} title={t('trace.openTrace')} onClick={onTrace}>
          <IconTrace size={15} />
        </button>
      )}
      {onDesktop && (
        <button type="button" className="right-rail-btn" aria-label={t('desktop.title')} title={t('desktop.title')} onClick={onDesktop}>
          <IconDesktop size={15} />
        </button>
      )}
    </aside>
  );
}
