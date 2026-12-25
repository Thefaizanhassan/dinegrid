import {
  ORDER_RADIUS_PRESETS,
  type BranchSettingsDto,
  type UpdateBranchSettingsInput,
} from '@dinegrid/shared';

/** The ordering-area form of an outlet, as typed (D-249). */
export type OrderAreaForm = {
  on: boolean;
  latitude: string;
  longitude: string;
  /** A preset in metres, or `custom`. */
  radius: string;
  customRadius: string;
};

export function orderAreaForm(s: BranchSettingsDto): OrderAreaForm {
  const preset = (ORDER_RADIUS_PRESETS as readonly number[]).includes(s.orderRadiusM);
  return {
    on: s.locationOrdering,
    latitude: s.location ? String(s.location.latitude) : '',
    longitude: s.location ? String(s.location.longitude) : '',
    radius: preset ? String(s.orderRadiusM) : 'custom',
    customRadius: preset ? '' : String(s.orderRadiusM),
  };
}

/** An empty box is sent as text so the server asks for a number instead of reading 0. */
const number = (text: string) => (text.trim() === '' ? NaN : Number(text.trim()));

/** What to send. The position is left out while both boxes are empty (never set). */
export function orderAreaBody(form: OrderAreaForm): UpdateBranchSettingsInput {
  const empty = form.latitude.trim() === '' && form.longitude.trim() === '';
  return {
    locationOrdering: form.on,
    orderRadiusM: number(form.radius === 'custom' ? form.customRadius : form.radius),
    ...(empty
      ? {}
      : { location: { latitude: number(form.latitude), longitude: number(form.longitude) } }),
  };
}

/** Coordinates pasted together, as maps copy them ("12.9716, 77.5946"), fill both boxes. */
export function splitCoordinates(text: string): { latitude: string; longitude: string } | null {
  const m = /^\s*\(?(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\)?\s*$/.exec(text);
  return m?.[1] && m[2] ? { latitude: m[1], longitude: m[2] } : null;
}
