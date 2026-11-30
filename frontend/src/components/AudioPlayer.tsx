import { useEffect, useMemo } from 'react';
import type { AudioResult } from '../api/client';
import { formatDuration } from '../lib/text';

interface Props {
  result: AudioResult;
}

/** Player + Download button for one generated clip. */
export function AudioPlayer({ result }: Props) {
  const url = useMemo(() => URL.createObjectURL(result.blob), [result.blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  return (
    <div className="player">
      <audio controls src={url} preload="auto" />
      <div className="player__meta">
        <span className="muted mono">{result.filename}</span>
        {result.durationSec !== null && (
          <span className="muted">{formatDuration(result.durationSec)}</span>
        )}
        <a className="btn btn--ghost" href={url} download={result.filename}>
          Download
        </a>
      </div>
    </div>
  );
}
