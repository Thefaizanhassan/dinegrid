import type { GuestDesign } from '@dinegrid/shared';
import { FoodMark } from '../FoodMark';
import { DishPhoto } from './DishPhoto';
import { priceLabel, type MenuItem } from '../menu';

/** Classic's dish row, also the base other templates restyle. */
export function ClassicDish({
  item,
  design,
  onOpen,
}: {
  item: MenuItem;
  design: GuestDesign;
  onOpen: () => void;
}) {
  const soldOut = item.availability === 'sold_out';
  return (
    <button
      type="button"
      className={`dish${soldOut ? ' dish--sold-out' : ''}`}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <span className="dish__text">
        <span className="dish__name">
          <FoodMark type={item.foodType} /> {item.name}
        </span>
        <span className="dish__price">{priceLabel(item.variants)}</span>
        {soldOut ? <span className="dish__tag">Sold out</span> : null}
        {design.showDescriptions && item.description ? (
          <span className="dish__description">{item.description}</span>
        ) : null}
      </span>
      <DishPhoto src={design.showPhotos ? item.imageUrl : null} className="dish__photo" size={88} />
    </button>
  );
}
