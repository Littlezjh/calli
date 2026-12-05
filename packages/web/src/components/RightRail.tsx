import { t } from '../i18n';
import { IconDesktop, IconFiles, IconTerminal, IconTrace, IconWorktree } from './icons';

interface Props {
  onFiles: () => void;
  onTerminal: () => void;
  onGit?: () => void;
  onTrace?: () => void;
  onDesktop?: () => void;
}

/**
 * Slim Alma-style vertical tool rail along the desktop right edge: keeps files, terminal,
 * Git, trace and remote desktop one click away while overview stays in the top bar.
 */
export function RightRail({ onFiles, onTerminal, onGit, onTrace, onDesktop }: Props) {
  return (
    <aside className="right-rail" aria-label={t('overview.label')}>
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
