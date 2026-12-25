import { updateBranchSettingsSchema, type BranchSettingsDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { orderAreaBody, orderAreaForm, splitCoordinates } from './order-area';

const settings: BranchSettingsDto = {
  branchId: 'b',
  orderConfirmation: 'staff',
  autoAssignWaiters: true,
  staffAlerts: 'assigned',
  upiQrOnBills: true,
  locationOrdering: true,
  location: { latitude: 12.971599, longitude: 77.594566 },
  orderRadiusM: 300,
  updatedAt: null,
  updatedBy: null,
};

describe('the ordering area form', () => {
  it('shows what is saved and sends it back unchanged', () => {
    for (const orderRadiusM of [300, 750]) {
      const form = orderAreaForm({ ...settings, orderRadiusM });
      expect(form.radius).toBe(orderRadiusM === 300 ? '300' : 'custom');
      expect(orderAreaBody(form)).toEqual({
        locationOrdering: true,
        orderRadiusM,
        location: settings.location,
      });
    }
  });

  it('leaves out a position never set, and never sends a half-filled one as 0', () => {
    const form = orderAreaForm({ ...settings, locationOrdering: false, location: null });
    expect(orderAreaBody(form)).toEqual({ locationOrdering: false, orderRadiusM: 300 });
    const half = orderAreaBody({ ...form, latitude: '12.9' });
    expect(updateBranchSettingsSchema.safeParse(half).success).toBe(false);
    const blank = orderAreaBody({ ...form, radius: 'custom', customRadius: '' });
    expect(updateBranchSettingsSchema.safeParse(blank).success).toBe(false);
  });

  it('splits coordinates pasted from a map', () => {
    expect(splitCoordinates('12.971599, 77.594566')).toEqual({
      latitude: '12.971599',
      longitude: '77.594566',
    });
    expect(splitCoordinates('(-33.8, 151.2)')).toEqual({ latitude: '-33.8', longitude: '151.2' });
    expect(splitCoordinates('12.971599')).toBeNull();
    expect(splitCoordinates('MG Road, 12')).toBeNull();
  });
});
