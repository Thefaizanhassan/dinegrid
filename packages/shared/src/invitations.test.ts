import { describe, expect, it } from 'vitest';
import { acceptInvitationSchema, invitationWhatsApp, inviteMemberSchema } from './tenancy';

describe('staff invitations (D-227)', () => {
  it('writes the WhatsApp message in the owner’s words and opens wa.me with it', () => {
    const { message, url } = invitationWhatsApp({
      name: 'Rahul',
      restaurantName: 'Masala House',
      roleLabel: 'Waiter',
      acceptUrl: 'https://dinegrid.in/invite/xxxxx',
      phoneE164: '+919876543210',
    });
    expect(message).toBe(
      "Hi Rahul!\n\nYou've been invited to join Masala House on DineGrid as a Waiter.\n\nClick below to accept your invitation:\nhttps://dinegrid.in/invite/xxxxx\n\nWelcome to the team!",
    );
    expect(url).toBe(`https://wa.me/919876543210?text=${encodeURIComponent(message)}`);
    expect(
      invitationWhatsApp({
        name: 'Asha',
        restaurantName: 'X',
        roleLabel: 'Accountant',
        acceptUrl: 'u',
        phoneE164: '+919876543210',
      }).message,
    ).toContain('as an Accountant.');
  });

  it('needs a name and a mobile number; the email is optional', () => {
    const base = { role: 'waiter', allBranches: true, name: ' Rahul ', phone: '98765 43210' };
    expect(inviteMemberSchema.parse(base)).toMatchObject({
      name: 'Rahul',
      phone: '+919876543210',
    });
    expect(inviteMemberSchema.parse({ ...base, email: '' }).email).toBeUndefined();
    expect(inviteMemberSchema.parse({ ...base, email: ' R@X.in ' }).email).toBe('r@x.in');
    expect(inviteMemberSchema.safeParse({ ...base, name: '' }).success).toBe(false);
    expect(inviteMemberSchema.safeParse({ ...base, phone: '' }).success).toBe(false);
    expect(inviteMemberSchema.safeParse({ ...base, email: 'nope' }).success).toBe(false);
    expect(acceptInvitationSchema.parse({ token: 'x'.repeat(43), email: 'A@b.co' }).email).toBe(
      'a@b.co',
    );
  });
});
