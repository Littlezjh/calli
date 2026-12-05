import { t } from '../i18n';
import { IconDesktop, IconFiles, IconOverview, IconTerminal, IconTrace, IconWorktree } from './icons';

interface Props {
  teamNeeds: number;
  onOverview: () => void;
  onFiles: () => void;
  onTerminal: () => void;
  onGit?: () => void;
  onTrace?: () => void;
  onDesktop?: () => void;
}

/**
 * Slim Alma-style vertical tool rail along the desktop right edge: keeps overview, files,
 * terminal, Git, trace and remote desktop one click away while leaving the conversation pure.
 */
export function RightRail({ teamNeeds, onOverview, onFiles, onTerminal, onGit, onTrace, onDesktop }: Props) {
  return (
    <aside className="right-rail" aria-label={t('overview.label')}>
      <button
        type="button"
        className={`right-rail-btn${teamNeeds > 0 ? ' attention' : ''}`}
        aria-label={t('overview.label')}
        title={teamNeeds ? t('overview.needsYou', teamNeeds) : t('overview.label')}
        onClick={onOverview}
      >
        <IconOverview size={15} />
        {teamNeeds > 0 && <span className="right-rail-dot" aria-hidden="true" />}
      </button>
      <button type="button" className="right-rail-btn" aria-label={t('files.files')} title={t('files.files')} onClick={onFiles}>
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
