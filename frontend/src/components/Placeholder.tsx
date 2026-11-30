interface Props {
  title: string;
  milestone: number;
  children?: React.ReactNode;
}

/** Temporary panel for tabs that are built in later milestones. */
export function Placeholder({ title, milestone, children }: Props) {
  return (
    <section className="card">
      <h2 className="card__title">{title}</h2>
      <p className="muted">Coming in Milestone {milestone}.</p>
      {children}
    </section>
  );
}
