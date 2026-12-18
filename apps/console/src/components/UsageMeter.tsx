/** "3 of 5 outlets" with a bar; unlimited plans show the count alone. */
export function UsageMeter({
  label,
  used,
  max,
}: {
  label: string;
  used: number;
  max: number | null;
}) {
  const pct = max === null || max === 0 ? 0 : Math.min(100, Math.round((used / max) * 100));
  const tone = max === null ? '' : pct >= 100 ? ' meter--full' : pct >= 80 ? ' meter--high' : '';
  return (
    <div className={`meter${tone}`}>
      <div className="meter__text">
        <span>{label}</span>
        <span className="meter__value">
          {used.toLocaleString('en-IN')}
          {max === null ? ' · unlimited' : ` of ${max.toLocaleString('en-IN')}`}
        </span>
      </div>
      {max === null ? null : (
        <div
          className="meter__bar"
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={used}
        >
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}
