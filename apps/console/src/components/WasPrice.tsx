import { formatInrShort } from '../lib/format';

/** The price before a discount, crossed out; read out as the usual price. */
export function WasPrice({ minor }: { minor: number }) {
  return (
    <del className="was-price">
      <span className="visually-hidden">Usual price </span>
      {formatInrShort(minor)}
    </del>
  );
}
