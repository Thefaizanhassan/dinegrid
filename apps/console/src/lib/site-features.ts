import { MEMBERSHIP_ROLES, ORDER_RADIUS_MAX_M, type PlanFeature } from '@dinegrid/shared';

/**
 * What the public website says DineGrid does (D-255), one entry per features page. Every line
 * describes something a restaurant can use today: change it with the feature, and never add
 * one that is still to come. What it depends on goes in `know`.
 */
export type FeatureArt =
  | 'phone'
  | 'area'
  | 'menu'
  | 'design'
  | 'qr'
  | 'counter'
  | 'kitchen'
  | 'call'
  | 'floor'
  | 'bill'
  | 'offers'
  | 'reports'
  | 'outlets'
  | 'staff'
  | 'stock';

export type SiteFeature = {
  slug: string;
  /** Short name, for lists and links. */
  name: string;
  /** The page's heading: what it gives, the second part in the accent face. */
  title: readonly [string, string];
  /** One or two sentences: what it is. Also the page's description for search engines. */
  lede: string;
  /** What it does. */
  does: readonly (readonly [string, string])[];
  /** What the restaurant gets from it. */
  benefits: readonly string[];
  /** How it is used, in order. */
  steps: readonly string[];
  /** Conditions and limits, said plainly. */
  know: readonly string[];
  art: FeatureArt;
  /** The part of a plan it belongs to; without it, it is in every plan. */
  needs?: PlanFeature;
  /** Named in the footer of every page. */
  footer?: boolean;
};

export type FeatureGroup = { name: string; lede: string; features: readonly SiteFeature[] };

export const FEATURE_GROUPS: readonly FeatureGroup[] = [
  {
    name: 'At the table',
    lede: 'What your guests see and use, on their own phones.',
    features: [
      {
        slug: 'qr-ordering',
        name: 'QR ordering',
        title: ['Guests order from their phones,', 'without an app.'],
        lede: 'Each table has its own QR code. A guest scans it, reads your menu, orders, follows the dishes and asks for the bill, all in the phone’s browser.',
        does: [
          [
            'Your menu, as it is right now',
            'Sections, search, a veg-only switch, photos, sizes and add-ons. A dish that has run out shows as sold out.',
          ],
          [
            'Everyone at the table can order',
            'Each guest joins from their own phone, with a name if they like, and sees the table’s orders.',
          ],
          [
            'Progress they can follow',
            'Confirmed, being prepared, ready, served: the guest’s phone says it as it happens.',
          ],
          [
            'Help is one tap away',
            'Call a waiter or ask for the bill from the same page, and see when someone is on the way.',
          ],
        ],
        benefits: [
          'Tables order when they are ready, not when someone is free to take it',
          'Nothing is misheard: the kitchen gets what the guest chose, with their note',
          'Prices always come from your menu; a phone cannot change them',
        ],
        steps: [
          'The guest scans the code on the table and taps Join table',
          'They choose dishes, sizes and add-ons and place the order',
          'Your staff confirm it, or the outlet confirms by itself, and the kitchen starts',
        ],
        know: [
          'Guests need a phone with a camera and a connection. For everyone else, staff take the order on their own screen.',
          'Guests can pay from their phone on plans with online payments, through your own Razorpay account.',
        ],
        art: 'phone',
        needs: 'qr_ordering',
        footer: true,
      },
      {
        slug: 'location-based-ordering',
        name: 'Location-based ordering',
        title: ['Take phone orders', 'only from inside your area.'],
        lede: 'Switch on an order area for an outlet, and phones can join a table and order only near it. A photo of your QR code is no use from across town.',
        does: [
          [
            'On or off for each outlet',
            'One switch in Outlet settings. It is off until you turn it on, and changing one outlet leaves the others as they are.',
          ],
          [
            'Your distance',
            `Choose 100 to 500 metres, or type any distance up to ${ORDER_RADIUS_MAX_M / 1000} km. The outlet’s position is shown on a map before you save.`,
          ],
          [
            'Checked by the server',
            'The position is checked when a guest joins a table and again with every order, not just on the screen.',
          ],
          [
            'Clear words for the guest',
            'Someone too far away is told to visit the restaurant or order at the counter.',
          ],
        ],
        benefits: [
          'No joke orders from people who are not in the restaurant',
          'Staff can trust that a new order comes from a guest who is there',
          'Orders your staff take always work, wherever they stand',
        ],
        steps: [
          'Stand in the outlet, open Outlet settings and press Use my current location',
          'Choose the distance and switch location-based ordering on',
          'Guests are asked for their location when they join a table',
        ],
        know: [
          'Guests have to allow their browser to use the location. Without it they cannot order from the phone.',
          'Phones can be 20 to 50 metres off indoors, so start with 100 metres or more and try it from the furthest table.',
        ],
        art: 'area',
        needs: 'qr_ordering',
        footer: true,
      },
      {
        slug: 'menu-management',
        name: 'Menu and categories',
        title: ['One menu to keep,', 'right in every outlet.'],
        lede: 'Build your menu once: categories, dishes, sizes, add-ons, photos and veg marks. Each outlet then says what it has today.',
        does: [
          [
            'Categories in your order',
            'Drag them into the order guests should read. The same order shows on the guest’s phone and on the staff’s screens.',
          ],
          [
            'Sizes, portions and add-ons',
            'Half and full, small and large, extras and choices, each with its own price, and how many a guest may take.',
          ],
          [
            'Sold out, per outlet',
            'Mark a dish sold out or not sold here for one outlet. Guests see it at once.',
          ],
          [
            'Nothing is lost',
            'A dish you take off the menu is archived and can come back. Old orders and bills keep the price they were sold at.',
          ],
        ],
        benefits: [
          'Change a price once, and every table shows it',
          'No “sorry, that’s finished” after the order is placed',
          'New dishes and seasonal menus without a printer',
        ],
        steps: [
          'Add your categories: starters, mains, drinks',
          'Add dishes with prices, veg or non-veg mark, add-ons and a photo',
          'Choose which kitchen station makes each dish',
        ],
        know: [
          'All outlets share one menu with the same prices. Availability is set for each outlet.',
        ],
        art: 'menu',
        footer: true,
      },
      {
        slug: 'guest-menu-design',
        name: 'Guest menu design',
        title: ['A menu that looks', 'like your restaurant.'],
        lede: 'Four menu templates, your logo, banner, colours and fonts. See the result on a phone before any guest does.',
        does: [
          [
            'Four templates',
            'Classic, Neon Chaat, Thali Royale and Ticket Counter: four different ways to show the same menu.',
          ],
          [
            'Your colours and type',
            'Change colours, fonts and layout, with a preview beside the controls for phone, tablet and desktop.',
          ],
          [
            'Publish when it is ready',
            'You work on a draft. Guests see nothing new until you press Publish.',
          ],
        ],
        benefits: [
          'Guests see your brand, not ours',
          'Try a new look in a quiet hour, with no risk to service',
        ],
        steps: [
          'Upload your logo and choose your colours',
          'Pick a template and change what you like',
          'Look at the preview, then publish',
        ],
        know: ['The guest’s page stays at DineGrid’s web address.'],
        art: 'design',
        needs: 'qr_ordering',
      },
      {
        slug: 'tables-and-qr-codes',
        name: 'Tables and QR codes',
        title: ['Every table has its place,', 'and its own code.'],
        lede: 'Set up floors and tables for each outlet, then design and print a QR code for every one of them.',
        does: [
          [
            'Floors, tables and seats',
            'Ground floor, terrace, family section: name them as you do, and give every table its code and seats.',
          ],
          [
            'QR code studio',
            'Choose the code’s colours and shapes and a table stand. A design that phones would struggle to read cannot be saved.',
          ],
          [
            'Print yourself',
            'Download one stand or all of them, or print plain cards for every table from the browser.',
          ],
          [
            'Replace a code',
            'If a code was copied or lost, make a new one for that table. The old print stops working.',
          ],
        ],
        benefits: [
          'Every order arrives with the right table on it',
          'Codes that match your tables and your brand',
          'Add a table before a busy weekend in a minute',
        ],
        steps: [
          'Add a floor, then its tables with their seats',
          'Choose a design in the QR code studio',
          'Print, and put each code on its table',
        ],
        know: ['How many tables you can have depends on your plan.'],
        art: 'qr',
        needs: 'qr_ordering',
        footer: true,
      },
    ],
  },
  {
    name: 'During service',
    lede: 'What your team works with, from the order to the last plate.',
    features: [
      {
        slug: 'order-management',
        name: 'Order management',
        title: ['All your orders', 'in one queue.'],
        lede: 'Orders from guests’ phones, from your waiters and from Zomato or Swiggy come together at the counter, and go to the kitchen the same way.',
        does: [
          [
            'Confirm, or let it confirm itself',
            'New phone orders chime at the counter, oldest first. Each outlet chooses whether staff confirm them or they go straight to the kitchen.',
          ],
          [
            'Staff take orders too',
            'Take order works on any phone or tablet, for guests who would rather talk to someone.',
          ],
          [
            'Delivery platform orders',
            'Type in an order from the Zomato or Swiggy tablet and the kitchen sees it with the others. The same order cannot be entered twice.',
          ],
          [
            'Reasons on record',
            'Turn down or cancel with a reason. The guest sees it, and so does your activity log.',
          ],
        ],
        benefits: [
          'One place to look, however the order came in',
          'Orders that wait too long are marked, before the guest complains',
          'A double tap or a poor connection never makes two orders',
        ],
        steps: [
          'An order arrives and the counter hears it',
          'Staff confirm it, or turn it down with a reason',
          'Everyone sees how far it has got, until it is served',
        ],
        know: [
          'DineGrid has no direct connection to Zomato or Swiggy. Orders arrive by themselves only through an authorised integration partner; until then staff type them in.',
        ],
        art: 'counter',
        footer: true,
      },
      {
        slug: 'kitchen-display',
        name: 'Kitchen display',
        title: ['Every station sees', 'only its dishes.'],
        lede: 'A live screen in place of paper tickets. Each station gets the dishes it cooks, oldest first, the moment an order is confirmed.',
        does: [
          [
            'Your stations',
            'Tandoor, fryer, bar, desserts: name them, and choose which station makes each dish or a whole category.',
          ],
          ['Dish by dish', 'Cooks tap Start, then Ready. A mistaken tap is undone one step.'],
          [
            'Live for everyone',
            'The waiter sees what is ready at the pass, and the guest’s phone follows along.',
          ],
        ],
        benefits: [
          'No paper to lose, smudge or carry',
          'No shouting across the pass to ask what is next',
          'The oldest ticket is always first, so no table is forgotten',
        ],
        steps: [
          'Add your stations and say what each one makes',
          'Open the kitchen page on a tablet at each station',
          'Confirmed orders split themselves between the stations',
        ],
        know: [
          'It runs in the browser of any tablet, laptop or phone. A small kitchen needs only one screen.',
        ],
        art: 'kitchen',
        needs: 'kitchen_display',
        footer: true,
      },
      {
        slug: 'waiter-calls',
        name: 'Waiter calls and assignments',
        title: ['Calls reach', 'the right waiter.'],
        lede: 'Give tables to waiters, and a guest’s call goes to the phone of the person who looks after that table.',
        does: [
          [
            'Who serves which table',
            'Managers assign tables, or DineGrid gives a table to a waiter on duty by itself.',
          ],
          [
            'My tables',
            'A waiter’s own page: calls first, then their tables, orders and the dishes ready to serve.',
          ],
          [
            'Handing over',
            'One table or all of them at the end of a shift. Open calls move with the table.',
          ],
          [
            'On duty',
            'Waiters go on and off duty. With automatic assignment on, the tables of someone who leaves go to a colleague.',
          ],
        ],
        benefits: [
          'Guests are not left waving across the room',
          'Two waiters do not walk to the same table',
          'Everyone knows whose table it is, also at shift change',
        ],
        steps: [
          'A guest taps Call a waiter or Ask for the bill',
          'The table’s waiter gets it on their phone and taps On my way',
          'The guest sees that someone is coming',
        ],
        know: [
          'A table without a waiter calls everyone in the outlet who answers calls.',
          'The waiter’s page has to be open in the phone’s browser to receive a call.',
        ],
        art: 'call',
        needs: 'waiter_app',
      },
      {
        slug: 'live-floor',
        name: 'Live floor view',
        title: ['Know every table', 'at a glance.'],
        lede: 'The whole outlet on one screen, each table coloured by what is happening there: free, seated, ordered, served, asking for the bill or just closed.',
        does: [
          [
            'List or 3D',
            'Tiles by floor, or a 3D room with your tables and chairs where they really stand.',
          ],
          [
            'Worked out, not typed in',
            'The state comes from the table’s guests, orders, kitchen and calls, so it is right without anyone keeping it up to date.',
          ],
          [
            'Act from the floor',
            'Open a table to see its guests, orders and waiter, hand it over, take an order or close it.',
          ],
        ],
        benefits: [
          'Seat the next guests without walking round',
          'See which table has waited longest, and which bill to bring next',
          'Run a full house from the door or the office',
        ],
        steps: [
          'Add your floors and tables',
          'Arrange the tables once, by dragging them into place',
          'Leave the page open: it changes by itself',
        ],
        know: ['Staff see the outlets they work in. The owner sees them all.'],
        art: 'floor',
      },
    ],
  },
  {
    name: 'Money and guests',
    lede: 'From the bill to the reasons people come back.',
    features: [
      {
        slug: 'billing-and-payments',
        name: 'Billing and payments',
        title: ['From the last dish', 'to a GST invoice.'],
        lede: 'The bill builds itself from what the table ordered. Take cash, card or UPI, split it, print it, and keep invoice numbers that never skip.',
        does: [
          [
            'GST worked out',
            'CGST and SGST on every bill, rounded to the rupee, with invoice numbers for each outlet and financial year.',
          ],
          [
            'Split and pay in parts',
            'Equally or by dish, with cash, card and UPI on one bill. Change is worked out for you.',
          ],
          [
            'UPI code for the exact amount',
            'With your UPI ID saved, an unpaid bill shows and prints a code. The guest scans it with any UPI app.',
          ],
          [
            'Discounts and refunds',
            'Discounts with a reason, an optional service charge, and refunds as credit notes.',
          ],
          [
            'Payment from the phone',
            'Guests can pay online through your own Razorpay account, on plans with online payments. The money goes to you.',
          ],
        ],
        benefits: [
          'Bills that add up, with nothing left off',
          'A faster table turn: the bill is ready when the guest asks',
          'Any earlier bill is found by day, number, table, name or mobile number',
        ],
        steps: [
          'The guest asks for the bill, and it is already there',
          'Give a discount or split it if you need to, and issue the invoice',
          'Take the payment, and print on A4 or an 80 mm roll',
        ],
        know: [
          'DineGrid does not see a payment made with the printed UPI code: staff check that it arrived and record it.',
          'Bills are tax invoices once the outlet’s GSTIN is filled in. Check your rate with your accountant.',
        ],
        art: 'bill',
        footer: true,
      },
      {
        slug: 'customers-and-offers',
        name: 'Customers, loyalty and coupons',
        title: ['Give your regulars', 'a reason to return.'],
        lede: 'Know who your regulars are, reward them with points and coupons, and hear what guests thought before they leave.',
        does: [
          [
            'Customers',
            'Visits, spending and favourite dishes, and groups such as new, regular and inactive.',
          ],
          [
            'Points and tiers',
            'Decide what ₹100 earns and what a point is worth. Points arrive when a bill is paid and go back with a refund.',
          ],
          [
            'Coupons',
            'With dates, outlets, a minimum bill and limits, all checked when they are used.',
          ],
          [
            'Reviews and feedback',
            'After the bill, guests rate the visit and find your Google review and Instagram links. This part is in every plan.',
          ],
        ],
        benefits: [
          'See who has stopped coming, while there is time to do something',
          'Offers that stop at their limit and on their last day',
          'Complaints reach you first, with a note on what was done',
        ],
        steps: [
          'Set what points are worth, and add a coupon',
          'On the bill, find the guest by mobile number and apply it',
          'Look at who came back',
        ],
        know: [
          'DineGrid does not send messages to your customers.',
          'Offers are for people who agreed to them, and anyone can ask to be removed.',
        ],
        art: 'offers',
        needs: 'loyalty',
      },
      {
        slug: 'reports',
        name: 'Reports and profit',
        title: ['See what sells,', 'and what it earns.'],
        lede: 'Sales, profit, kitchen times and staff, for one outlet or all of them, ready to download or print.',
        does: [
          [
            'Sales, every way you look at them',
            'By period, outlet, category, dish, payment method and where the order came from.',
          ],
          [
            'Profit',
            'What dishes cost against what they sold for, and an estimated operating profit once you add rent, salaries and other running costs.',
          ],
          [
            'Service and people',
            'Busy hours, lost orders, kitchen times, table turnover, and who worked when.',
          ],
        ],
        benefits: [
          'Drop the dish that sells well and earns nothing',
          'Put people on when the restaurant is really busy',
          'Send your accountant a file, not a pile of paper',
        ],
        steps: [
          'Choose a period and an outlet',
          'Read the report on the screen',
          'Download it for Excel, print it, or save it as PDF',
        ],
        know: [
          'Profit needs recipes with ingredient costs. The page says how much of your sales has them.',
          'Reports across all outlets at once depend on your plan.',
        ],
        art: 'reports',
        needs: 'advanced_reports',
        footer: true,
      },
    ],
  },
  {
    name: 'Running the business',
    lede: 'What the owner and managers set up and keep an eye on.',
    features: [
      {
        slug: 'outlets',
        name: 'Restaurant and outlets',
        title: ['Many outlets,', 'one account.'],
        lede: 'Open a second branch without starting again. Outlets share your brand and menu, and keep their own tables, staff, stock and bills.',
        does: [
          [
            'Its own details',
            'Address, GSTIN and invoice numbers for each outlet, so its bills are right.',
          ],
          [
            'Its own way of working',
            'Order confirmation, order area, UPI code, kitchen stations and what is available today are set per outlet.',
          ],
          [
            'Moving between them',
            'Choose an outlet at the top of a page. The device remembers it.',
          ],
          [
            'More than one restaurant',
            'One sign-in can belong to several restaurants, each with its own data.',
          ],
        ],
        benefits: [
          'A change to the menu reaches every branch',
          'Managers see their own outlet, you see them all',
          'The next branch starts with your menu and your brand in place',
        ],
        steps: [
          'Register your restaurant and add its first outlet',
          'Add tables and staff to it',
          'Add the next outlet when you are ready',
        ],
        know: ['How many outlets you can have depends on your plan.'],
        art: 'outlets',
        footer: true,
      },
      {
        slug: 'staff-and-roles',
        name: 'Staff and roles',
        title: ['Everyone sees', 'what their job needs.'],
        lede: `${MEMBERSHIP_ROLES.length} roles, from owner to kitchen staff. Each person has their own sign-in, their own screens and the outlets they work in.`,
        does: [
          [
            'Invite with a link',
            'Create an invitation and send it on WhatsApp or by copying the link. The person chooses a password and is in.',
          ],
          [
            'Roles that fit a restaurant',
            'Owner, restaurant manager, branch manager, counter, waiter, kitchen manager, kitchen staff and accountant.',
          ],
          [
            'Limited to their outlets',
            'A branch manager runs one branch and does not see the others.',
          ],
          [
            'An activity log',
            'Who changed a price, refunded a bill or cancelled an order, and when.',
          ],
        ],
        benefits: [
          'Only people who should can give discounts and refunds',
          'Someone who leaves loses access the same minute',
          'Questions are settled with a record, not a memory',
        ],
        steps: [
          'Invite a person with their name and mobile number',
          'Choose the role and the outlets',
          'Send the link',
        ],
        know: [
          'WhatsApp opens on your phone with the message ready; you send it yourself.',
          'How many staff you can have depends on your plan.',
        ],
        art: 'staff',
        footer: true,
      },
      {
        slug: 'inventory',
        name: 'Inventory and food cost',
        title: ['Stock that counts', 'itself down.'],
        lede: 'Write down what a portion uses, and every confirmed order takes its ingredients out of stock.',
        does: [
          [
            'Recipes',
            'What each size and add-on uses, what a portion costs, and its share of the price.',
          ],
          [
            'Low stock warnings',
            'Set the level at which to reorder, and the dashboard lists what is running out.',
          ],
          [
            'Purchase orders',
            'Order from your suppliers, receive the delivery in one or more parts, and stock and cost are brought up to date.',
          ],
          [
            'Counts and waste',
            'Type in what is on the shelf, record what was spoiled, and see where the difference is.',
          ],
        ],
        benefits: [
          'Know what a dish really costs before you price it',
          'Reorder in time, not on a busy Saturday',
          'See where more was used than sold',
        ],
        steps: [
          'Add ingredients with their cost',
          'Write the recipes of the dishes you sell most',
          'Set the opening stock, and serve as usual',
        ],
        know: [
          'Going below zero never stops a sale; it is marked for you to check.',
          'DineGrid prepares the purchase order. You send it to the supplier.',
        ],
        art: 'stock',
        needs: 'inventory',
      },
    ],
  },
];

export const FEATURES: readonly SiteFeature[] = FEATURE_GROUPS.flatMap((g) => g.features);

export function featureBySlug(slug: string | undefined): SiteFeature | undefined {
  return FEATURES.find((f) => f.slug === slug);
}

/** Three to read next: the others of the same group, then the groups after it. */
export function nextFeatures(feature: SiteFeature, count = 3): SiteFeature[] {
  const at = FEATURES.indexOf(feature);
  return [...FEATURES.slice(at + 1), ...FEATURES.slice(0, at)].slice(0, count);
}
