import { ApiError } from '../api/client';

interface Props {
  error: unknown;
}

/** Red message box showing the backend's `error` and any `details` lines. */
export function ErrorBox({ error }: Props) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : String(error);
  const details = error instanceof ApiError ? error.details : [];
  return (
    <div className="alert alert--error" role="alert">
      <strong>{message}</strong>
      {details.length > 0 && (
        <ul>
          {details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
