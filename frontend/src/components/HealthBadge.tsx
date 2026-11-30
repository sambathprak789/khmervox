import type { HealthState } from '../lib/useHealth';

interface Props {
  state: HealthState;
}

function gpuLabel(gpu: string | null): string {
  if (!gpu) return 'CPU';
  // "Tesla T4" → "T4", "NVIDIA A100-SXM4-40GB" → "A100-SXM4-40GB"
  return gpu.replace(/^(NVIDIA|Tesla)\s+/i, '');
}

export function HealthBadge({ state }: Props) {
  let tone: 'ok' | 'warn' | 'bad' | 'idle';
  let label: string;
  let title: string;

  switch (state.kind) {
    case 'checking':
      tone = 'idle';
      label = 'Checking…';
      title = 'Contacting the backend';
      break;
    case 'ready': {
      const h = state.health;
      const onCpu = h.engine === 'voxcpm' && h.device !== 'cuda';
      tone = onCpu ? 'warn' : 'ok';
      label = onCpu ? 'Running on CPU — very slow' : `Ready (${gpuLabel(h.gpu)})`;
      const mem =
        h.gpu_memory_used_mb !== null && h.gpu_memory_total_mb !== null
          ? ` · GPU ${Math.round(h.gpu_memory_used_mb)} / ${Math.round(h.gpu_memory_total_mb)} MB`
          : '';
      const cpuHint = onCpu
        ? 'Colab gave this session no GPU. Disconnect and delete the runtime, choose T4 GPU, then Run all. · '
        : '';
      title = `${cpuHint}${h.model}${h.engine === 'fake' ? ' (fake engine)' : ''}${mem} · disk free ${h.disk_free_gb.toFixed(1)} GB`;
      break;
    }
    case 'loading':
      tone = 'warn';
      label = 'Backend not ready: loading model…';
      title = state.health.model;
      break;
    case 'failed':
      tone = 'bad';
      label = 'Backend not ready';
      title = state.health.error ?? 'The model failed to load. Check the Colab notebook output.';
      break;
    case 'unauthorized':
      tone = 'bad';
      label = 'Not signed in';
      title = 'Open the link printed by the Colab notebook.';
      break;
    case 'disconnected':
      tone = 'bad';
      label = 'Colab disconnected';
      title = state.message;
      break;
  }

  return (
    <span className={`health health--${tone}`} title={title} role="status" aria-live="polite">
      <span className="health__dot" aria-hidden="true" />
      {label}
    </span>
  );
}
