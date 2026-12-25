import type { Progress } from './useJob';
import './settings.css';

/** A groove that fills, and what is happening. It stands still between steps: nothing spins. */
export function ProgressLine({ title, progress }: { title: string; progress: Progress }) {
  const pct = Math.round((progress.part ?? 0) * 100);
  return (
    <div className="ph-settings-job" role="status">
      <p>{title}</p>
      <div className="ph-settings-groove" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.part === null ? undefined : pct}>
        <i style={filled(progress.part ?? 0)} />
      </div>
      <p>{progress.label}</p>
    </div>
  );
}

const filled = (part: number) => ({ transform: `scaleX(${Math.max(0.02, part)})` });
