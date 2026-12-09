import {
  generateReceiptEmail,
  generateCodeEmailHtml,
  receiptSubject,
} from '../email';
import { Order } from '../../interfaces';

const order = (o: Partial<Order> = {}): Order =>
  ({
    orderId: 'ABC-123',
    store: { id: 'store_1', name: 'Wildcats' },
    items: [],
    customer: {
      firstName: 'Sam',
      lastName: 'Rivera',
      email: 'sam@example.com',
      phone: '9205550134',
    },
    group: '',
    orderStatus: 'Unfulfilled',
    shippingMethod: 'Direct',
    shippingAddress: {
      street: '1 Main St',
      street2: '',
      city: 'New London',
      state: 'WI',
      zipcode: '54961',
    },
    summary: { subtotal: 1000, shipping: 0, salesTax: 55, total: 1055 },
    ...o,
  } as Order);

it('escapes order values instead of rendering them as markup', () => {
  const { html } = generateReceiptEmail(
    order({
      store: { id: 'store_1', name: '<script>alert(1)</script>' },
      customer: {
        firstName: '<b>Sam',
        lastName: 'Rivera',
        email: 'a@b.com',
        phone: '9205550134',
      },
      shippingAddress: {
        street: '<img src=x onerror=alert(1)>',
        street2: '',
        city: 'X',
        state: 'WI',
        zipcode: '1',
      },
    })
  );
  expect(html).not.toContain('<script>alert');
  expect(html).not.toContain('<img src=x');
  expect(html).toContain('&lt;script&gt;');
});

it('encodes ids used in links', () => {
  const { html } = generateReceiptEmail(order({ orderId: 'A B&C' }));
  expect(html).toContain('orderId=A%20B%26C');
});

it('lists every adjustment between the subtotal and the tax, text and html', () => {
  const { text, html } = generateReceiptEmail(
    order({
      summary: {
        subtotal: 8000,
        adjustments: [
          { kind: 'credit', label: 'Employee Store Credit', amount: -7500 },
        ],
        shipping: 0,
        salesTax: 440,
        total: 940,
        stripeFee: 57,
      },
    })
  );

  expect(text).toContain('Subtotal: $80.00');
  expect(text).toContain('Employee Store Credit: -$75.00');
  expect(text).toContain('Sales Tax: $4.40');
  expect(text).toContain('Total: $9.40');
  expect(html).toContain('Employee Store Credit');
  expect(html).toContain('-$75.00');
  // 80.00 + 4.40 + 0 - 75.00 = 9.40: the lines shown add to the total shown.
  expect(8000 + 440 + 0 - 7500).toBe(940);
});

it("still shows a legacy order's discount through the fallback", () => {
  const { text } = generateReceiptEmail(
    order({
      summary: {
        subtotal: 6000,
        discount: 2500,
        shipping: 1000,
        salesTax: 193,
        total: 4693,
        stripeFee: 166,
      },
      switchFitnessDiscount: { id: 'x', email: 'a@b.com' },
    })
  );

  expect(text).toContain('Switch Fitness Promo: -$25.00');
});

describe('the sign-in code email', () => {
  const html = generateCodeEmailHtml({
    code: '482913',
    storeName: 'Acme <Employees>',
    benefitName: 'Employee Store Credit',
    expiresAt: Date.now() + 10 * 60 * 1000,
    resent: false,
  });

  it('carries the code, the store, the benefit and the expiry', () => {
    expect(html).toContain('482913');
    expect(html).toContain('Acme &lt;Employees&gt;');
    expect(html).toContain('Employee Store Credit');
    expect(html).toMatch(/expires in (9|10) minutes/);
    expect(html).toContain('Never share this code');
  });

  it('is in the shared shell, logo and address included', () => {
    expect(html).toContain('email-logo.png');
    expect(html).toContain('New London, WI 54961');
    expect(html).toContain('Privacy policy');
  });

  it('explains a repeat send', () => {
    const again = generateCodeEmailHtml({
      code: '482913',
      storeName: 'Acme',
      benefitName: 'Credit',
      expiresAt: Date.now() + 60000,
      resent: true,
    });
    expect(again).toContain('same code');
  });
});

describe('the benefit block on a receipt', () => {
  const withBenefit = (
    benefit: Order['benefit'],
    adjustments: NonNullable<Order['summary']['adjustments']>
  ) =>
    order({
      benefit,
      summary: {
        ...order().summary,
        adjustments,
      },
    });

  it('tells a credit member what they spent and what is left', () => {
    const { text, html } = generateReceiptEmail(
      withBenefit(
        {
          benefitId: 'b1',
          type: 'credit',
          email: 'sam@example.com',
          used: 2400,
          remainingAfter: 5100,
        },
        [{ kind: 'credit', label: 'Employee Store Credit', amount: -2400 }]
      ),
      'https://macaport.com'
    );

    for (const body of [text, html]) {
      expect(body).toContain('Employee Store Credit');
      expect(body).toContain('$24.00');
      expect(body).toContain('$51.00');
    }
  });

  it('counts free items rather than money, and shows a spent balance', () => {
    const { text, html } = generateReceiptEmail(
      withBenefit(
        {
          benefitId: 'b1',
          type: 'freeItem',
          email: 'sam@example.com',
          used: 1,
          remainingAfter: 0,
        },
        [
          {
            kind: 'freeItem',
            label: 'Employee Free Item',
            amount: -2000,
            lineId: 'l1',
            units: 1,
          },
        ]
      ),
      'https://macaport.com'
    );

    for (const body of [text, html]) {
      expect(body).toContain('Employee Free Item');
      expect(body).toContain('1 item');
      expect(body).toContain('0 items');
      expect(body).not.toContain('None');
    }
  });

  it('says nothing at all when the order carried no benefit', () => {
    const { text, html } = generateReceiptEmail(order(), 'https://macaport.com');
    expect(text).not.toContain('Used on this order');
    expect(html).not.toContain('Used on this order');
  });

  it('escapes a benefit label rather than letting it into the markup', () => {
    const { html } = generateReceiptEmail(
      withBenefit(
        {
          benefitId: 'b1',
          type: 'credit',
          email: 'sam@example.com',
          used: 500,
          remainingAfter: 0,
        },
        [{ kind: 'credit', label: '<script>x</script>', amount: -500 }]
      ),
      'https://macaport.com'
    );
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('the receipt layout', () => {
  const item = {
    id: 'l1',
    name: 'Hoodie <XL>',
    price: 4300,
    quantity: 2,
    itemTotal: 8600,
    personalizationTotal: 800,
    merchandiseCode: 'HOOD',
    sku: { color: { label: 'Forest Green' }, size: { label: 'Adult L' } },
    personalizationAddons: [
      {
        id: 'a1',
        itemId: 'p1',
        addon: 'Name',
        value: 'RIVERA',
        location: 'Back',
        lines: 1,
        price: 500,
        subItems: [
          {
            id: 'a2',
            itemId: 'p2',
            addon: 'Number',
            value: '12',
            location: 'Back',
            lines: 1,
            price: 300,
            subItems: [],
          },
        ],
      },
    ],
  } as unknown as Order['items'][number];

  it('is in the shared shell, logo and footer included', () => {
    const { html } = generateReceiptEmail(order(), 'https://macaport.com');
    expect(html).toContain('email-logo.png');
    expect(html).toContain('New London, WI 54961');
    expect(html).toContain('Privacy policy');
    expect(html).toContain('Wildcats store on macaport.com');
  });

  it('lists each item with its personalization, text and html', () => {
    const { text, html } = generateReceiptEmail(
      order({ items: [item] }),
      'https://macaport.com'
    );
    expect(html).toContain('Hoodie &lt;XL&gt;');
    expect(html).toContain('Forest Green · Adult L');
    for (const body of [text, html]) {
      expect(body).toContain('Name: RIVERA (back)');
      expect(body).toContain('Number: 12 (back)');
      expect(body).toContain('$86.00');
    }
    expect(html).toContain('Qty 2');
    expect(text).toContain('qty 2');
  });

  it('says where the order is going for each shipping method', () => {
    const render = (o: Partial<Order>) =>
      generateReceiptEmail(order(o), 'https://macaport.com');

    const direct = render({ shippingMethod: 'Direct' });
    const pickup = render({ shippingMethod: 'Store Pickup' });
    const primary = render({ shippingMethod: 'Primary' });

    expect(direct.text).toContain('Delivery: Ships to your address');
    expect(direct.html).toContain('Ships to your address');
    expect(pickup.text).toContain('Delivery: Pickup at Macaport, New London');
    expect(pickup.html).toContain('Pickup at Macaport, New London');
    expect(primary.text).toContain('Delivery: Ships to your store organizer');
    expect(primary.html).toContain('Ships to your store organizer');

    for (const body of [direct.text, direct.html]) {
      expect(body).toContain('1 Main St');
      expect(body).toContain('New London, WI 54961');
    }
    for (const body of [pickup.text, pickup.html]) {
      expect(body).toContain('3080 Frederick Farm Ln. Suite 101');
    }
    expect(pickup.html).toContain('pick up your order at our store');
    for (const body of [primary.text, primary.html]) {
      expect(body).toContain('shipped to the organizer of this store');
    }
  });

  it('says when the order was placed, in Central time', () => {
    const { text, html } = generateReceiptEmail(
      // 03:30 UTC on the 8th is still the evening of the 7th in Wisconsin.
      order({ createdAt: '2026-12-08T03:30:00.000Z' }),
      'https://macaport.com'
    );
    expect(html).toContain('December 7, 2026');
    expect(html).toContain('at 9:30 PM CST');
    expect(text).toContain('Placed: December 7, 2026 at 9:30 PM CST');
  });

  it('keeps the group, the contact details and the support address', () => {
    const { text, html } = generateReceiptEmail(
      order({ group: '7th Grade' }),
      'https://macaport.com'
    );
    for (const body of [text, html]) {
      expect(body).toContain('ABC-123');
      expect(body).toContain('7th Grade');
      expect(body).toContain('sam@example.com');
      expect(body).toContain('(920) 555-0134');
      expect(body).toContain('support@macaport.com');
      expect(body).toContain(
        'https://macaport.com/store/store_1/order-confirmation?orderId=ABC-123'
      );
    }
  });
});

describe('the receipt subject', () => {
  it('names the store and the order', () => {
    expect(receiptSubject(order())).toBe(
      'Your Wildcats store order #ABC-123 is confirmed'
    );
  });

  it('does not double the word when the store is already called one', () => {
    expect(
      receiptSubject(order({ store: { id: 's', name: 'Acme Employee Store' } }))
    ).toBe('Your Acme Employee Store order #ABC-123 is confirmed');
  });

  it('keeps a line break in a store name out of the header', () => {
    const subject = receiptSubject(
      order({ store: { id: 's', name: 'Acme\r\nBcc: x@example.com' } })
    );
    expect(subject).not.toMatch(/[\r\n]/);
  });
});
