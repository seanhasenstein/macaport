import { formatDateValue, formatPhoneNumber, formatToMoney } from './index';
import {
  confirmationNote,
  nextStep,
  FABRIC_OPTIONS,
  SHIPPING_OPTIONS,
  PERSONALIZATION_OPTIONS,
  SIZE_MIX_OPTIONS,
  AUDIENCE_OPTIONS,
  inquiryLabel,
  joinLabels,
  productLabel,
  OTHER_PRODUCT_ID,
  SHIPPED_TO_ME,
} from './contact';
import {
  FREE_ITEM_NOTE,
  needsFreeItemNote,
  orderAdjustments,
  splitAdjustments,
  summarizeBenefitUse,
} from './benefitDisplay';
import { storePhrase } from '../core/verification/email';
import { siteBaseUrl } from './internalRequest';
import { Order } from '../interfaces';

const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;

// Email clients render borders more faintly than a browser does, and several
// strip background colours entirely — which leaves the border as the only thing
// holding a box together. These sit a step darker than the equivalents in
// styles/theme.ts for that reason.
const BORDER = '#d4d4d4'; // card and callout outlines
const BORDER_SOFT = '#e5e5e5'; // dividers between rows
const BORDER_BRAND = '#b5d5c2'; // the green disclaimer callout
const PAGE_BG = '#f0f0f0'; // the ground both contact emails sit on

// One source for the logo, used by the contact shell and the order receipt.
// Previously two separate Cloudinary files — a transparent one and a flattened
// one — which meant a logo change had to be made twice and could be made
// inconsistently. This has an alpha channel and sits correctly on the shell's
// grey ground, which the receipt now shares with every other email.
//
// Remote images are how email works, so the host of this file learns the
// recipient's IP address and roughly when they opened the message. That is
// disclosed in the privacy policy, and it is the reason this lives on
// Macaport's own S3 bucket rather than on a third party's CDN.
// Cropped and sized for email specifically, which is why it is not the same
// file as the site logo: no transparent padding, and 400px wide so it still
// gets a clean 2x on a retina screen without shipping a 1492px original to
// every inbox.
const LOGO_URL =
  'https://macaport-public.s3.us-east-2.amazonaws.com/email-logo.png';

// 400x105 at source. Both call sites constrain one dimension and let the other
// follow, so the intrinsic ratio is what keeps it undistorted — and Outlook
// ignores CSS sizing on images, so the width and height attributes derived
// from this are the only thing standing between it and a 400px logo.
const LOGO_RATIO = 400 / 105;

// One source for the postal address. It appears in the confirmation footer,
// where it does double duty: a real address is one of the signals that keeps
// mail out of spam folders, and this is a place customers actually collect
// orders from.
export const MACAPORT_ADDRESS =
  'Macaport LLC, 3080 Frederick Farm Ln. Suite 101, New London, WI 54961';

// Everything interpolated below is typed by a stranger. Without this a stray
// angle bracket in a message breaks the layout, and a deliberate one puts
// arbitrary markup in Macaport's inbox.
function escapeHtml(value: string) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Message bodies arrive with real line breaks in them. Escaped first, so this
// is the only markup that survives from user input.
function escapeMultiline(value: string) {
  return escapeHtml(value).replace(/\r?\n/g, '<br />');
}

// Label above value rather than beside it: these values run long (a products
// line with quantities, a pasted message) and a two-column layout collapses
// unpredictably on a phone. The value is inserted as-is, so callers escape it —
// the message row needs its line breaks turned into markup after escaping.
function summaryRowHtml(label: string, value: string, last = false) {
  return `<tr><td style="padding:14px 0;${
    last ? '' : `border-bottom:1px solid ${BORDER_SOFT};`
  }"><div style="margin:0 0 3px;color:#737373;font-family:${FONT};font-size:12px;line-height:1.4;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;">${escapeHtml(
    label
  )}</div><div style="margin:0;color:#171717;font-family:${FONT};font-size:15px;line-height:1.55;">${value}</div></td></tr>`;
}

// Shared between the two emails so their headers line up: both open with a
// title block, state the reference and when it arrived, then rule off before
// the detail starts.
// The kicker above the title. Uppercase micro-type, and the only thing in the
// email set that way apart from the row labels — which is why section headings
// below are deliberately not.
const eyebrow = (text: string, top: number) =>
  `<p style="margin:${top}px 0 0;color:#a1a1a1;font-family:${FONT};font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;">${text}</p>`;

// Sentence case, dark, and a size up. An uppercase grey section heading sat
// directly above an uppercase grey row label, and two near-identical labels in
// a row read as one element repeated rather than as a heading and its content.
// Differing by case, colour, weight and size at once makes the levels obvious.
const sectionHeading = (text: string, top: number) =>
  `<p style="margin:${top}px 0 2px;color:#171717;font-family:${FONT};font-size:14px;font-weight:600;line-height:1.4;">${text}</p>`;

const table = (rows: string) =>
  `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tbody>${rows}</tbody></table>`;

// The same green pill the success screen shows the moment they hit send, so
// the email reads as a continuation of that rather than an unrelated message.
// Text only. The success screen pairs this with a check icon, but that is an
// inline SVG in a font stack we control; in email, images are blocked by
// default and a check character is at the mercy of whatever symbol font the
// client falls back to. The colour and the wording already do the work.
const badge = (text: string) =>
  `<p style="margin:0 0 14px;"><span style="display:inline-block;padding:6px 12px;font-family:${FONT};font-size:12px;font-weight:600;line-height:1.3;color:#0d6b2b;background-color:#f1f7f3;border:1px solid ${BORDER_BRAND};border-radius:999px;">${text}</span></p>`;

const metaLine = (id: string, date: string) =>
  `<p style="margin:12px 0 0;color:#737373;font-family:${FONT};font-size:13px;line-height:1.5;">Reference #${escapeHtml(
    id
  )} &nbsp;&middot;&nbsp; ${escapeHtml(date)}</p>`;

// A rule rather than a bordered box: a hairline is the one divider every mail
// client renders the same way.
const divider = (top: number) =>
  `<div style="margin:${top}px 0 0;height:1px;background-color:${BORDER};font-size:0;line-height:0;">&nbsp;</div>`;

interface Message {
  inquiryType?: string;
  personalization?: string[];
  personalizationOther?: string;
  schedule?: string;
  sizeMix?: string[];
  eventName?: string;
  eventDates?: string;
  eventHours?: string;
  venue?: string;
  venueSetting?: string;
  power?: string;
  eventType?: string;
  audience?: string[];
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  organization?: string;
  website?: string;
  shipToAddress?: string;
  products?: string[];
  quantities?: Record<string, string>;
  productOther?: string;
  orderNumber?: string;
  decoration?: string;
  fabric?: string[];
  colors?: string;
  artwork?: string;
  delivery?: string;
  shipping?: string[];
  neededBy?: string;
  groupSize?: string;
  openTiming?: string;
  storeDuration?: string;
  message: string;
}

interface EmailParams extends Message {
  id: string;
  date: string;
}

// What the enquiry is, written for whoever has to action it. Deliberately not
// the INQUIRY_OPTIONS labels, which are phrased as a customer answering "what
// is this about?" — "A new custom apparel order" set in bold at the top of an
// email reads for a moment like an order that was actually placed. These name
// the request instead, and are short enough to survive an inbox subject line.
const ADMIN_HEADINGS: Record<string, string> = {
  apparel: 'Apparel quote request',
  'team-store': 'Online store request',
  'gang-sheets': 'Gang sheet question',
  onsite: 'Onsite printing request',
  existing: 'Question about an existing order',
  'missed-deadline': 'Missed store deadline',
  other: 'General inquiry',
};

const adminHeading = (inquiryType?: string) =>
  ADMIN_HEADINGS[inquiryType ?? ''] ?? 'Contact form message';

// "Apparel quote request from Sean Hasenstein [#7R3VG9]" rather than the same
// six words on every message. The inbox list is the first place these get
// triaged, and it is the only place the subject does any work.
//
// The name is collapsed to one line first. A subject header cannot contain a
// line break, and this is the one place a stranger's typing reaches one — the
// old subject was a fixed string plus a generated id, so nothing user-supplied
// could get in. Long names are cut so the useful part survives the inbox
// column, which truncates around 70 characters anyway.
export function contactSubject(message: Message, id: string) {
  const raw = `${message.firstName ?? ''} ${message.lastName ?? ''}`;
  const name = String(raw)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

  // The order number is the first thing anyone looks up to answer one of these,
  // so it belongs where it can be read and searched without opening the email.
  const orderNumber = message.orderNumber?.trim();
  const heading =
    message.inquiryType === 'existing' && orderNumber
      ? `Question about order #${orderNumber}`
      : adminHeading(message.inquiryType);

  return `${heading}${name ? ` from ${name}` : ''} [#${id}]`;
}

// Written for the person who sent it, not for whoever has to action it, so
// these are not ADMIN_HEADINGS. Specific enough to find in a search weeks
// later, and to tell apart from a second enquiry about something else.
//
// missed-deadline says "request" rather than naming the miss. It matches the
// button they pressed to get here, and "Missed store deadline" is a fair label
// for a work queue and an unkind thing to put in the inbox of someone already
// apologising for it.
const CUSTOMER_SUBJECTS: Record<string, string> = {
  'missed-deadline': 'We got your request',
  apparel: 'We got your apparel quote request',
  'team-store': 'We got your online store request',
  'gang-sheets': 'We got your gang sheet question',
  onsite: 'We got your onsite printing request',
  // Not "about your order". This path is for a question about an order or a
  // store, and the form only asks for a store name and an order number, both
  // optional — so someone chasing an order without the number to hand looks
  // exactly like someone asking about a store. Naming the wrong one reads as
  // not having understood them, which is worse than not naming it.
  existing: 'We got your question',
};

// What arrived, short enough for a pill. Separate from CUSTOMER_SUBJECTS
// rather than derived from it: a subject line has room for "apparel quote
// request" and a badge does not, and squeezing one into the other would make
// both worse.
const BADGE_LABELS: Record<string, string> = {
  apparel: 'Quote request received',
  'team-store': 'Store request received',
  'gang-sheets': 'Question received',
  onsite: 'Event request received',
  existing: 'Question received',
  'missed-deadline': 'Request received',
};

export const badgeLabel = (inquiryType?: string) =>
  BADGE_LABELS[inquiryType ?? ''] ?? 'Message received';

// How each path refers to what arrived, once it has something of theirs to
// attach it to. The preposition is not interchangeable: "for Lincoln
// Invitational" means we would print at it, "about Waupaca Hockey" means they
// are asking after it. Getting that backwards on missed-deadline would read as
// though we were quoting someone a new job they never asked for.
const HEADING_PHRASING: Record<string, { noun: string; preposition: string }> =
  {
    apparel: { noun: 'quote request', preposition: 'for' },
    'team-store': { noun: 'store request', preposition: 'for' },
    onsite: { noun: 'request', preposition: 'for' },
    'missed-deadline': { noun: 'request', preposition: 'about' },
    existing: { noun: 'question', preposition: 'about' },
  };

// Long enough for a real event or organization name — "New London Gridiron
// Club" is 24 — and short enough that whatever comes back is still a heading.
// None of these fields is length-limited on the form, on purpose: rejecting a
// submission over a display concern would turn away a lead. So the guard lives
// here, where the cost of an overlong value is a heading nobody can read, and
// the answer is to leave it out of the heading rather than to refuse it.
const SUBJECT_MAX_LENGTH = 60;

// Whitespace is collapsed rather than trimmed alone. A name pasted out of a
// spreadsheet can arrive with a newline in the middle of it, which is invisible
// in the HTML heading and breaks the sentence in two in the plain-text part.
function nameable(value?: string) {
  const collapsed = (value ?? '').replace(/\s+/g, ' ').trim();

  return collapsed.length > SUBJECT_MAX_LENGTH ? '' : collapsed;
}

// The one thing in the enquiry that only this customer could have told us.
// gang-sheets and other are absent on purpose — neither form asks for anything
// nameable, so there is never a subject to find.
function headingSubject(message: Message) {
  switch (message.inquiryType) {
    case 'onsite':
      return nameable(message.eventName);
    case 'existing': {
      // Order number first: it is the more specific of the two, and someone
      // who has it to hand is asking about that order rather than the store.
      const orderNumber = nameable(message.orderNumber);
      return orderNumber
        ? `order #${orderNumber}`
        : nameable(message.organization);
    }
    case 'apparel':
    case 'team-store':
    case 'missed-deadline':
      return nameable(message.organization);
    default:
      return '';
  }
}

// "We have your request for Lincoln Invitational." — the half of the opening
// that could only have come from this customer. Empty whenever there is nothing
// of theirs to name, which is what both callers branch on.
function haveClause(message: Message) {
  const phrasing = HEADING_PHRASING[message.inquiryType ?? ''];
  const subject = headingSubject(message);

  if (!phrasing || !subject) return '';

  return `We have your ${phrasing.noun} ${phrasing.preposition} ${subject}.`;
}

// The badge above this can only say what kind of enquiry arrived. The heading
// says which one. Because the second half comes from what they typed, the two
// lines cannot restate each other the way "Message received" over "We got your
// message" did.
//
// Where there is nothing to name it stops at the thanks rather than padding out
// to "We have your quote request", which is the badge again in a larger font.
// That is always the case on gang-sheets and other, and happens on apparel and
// existing whenever the optional field was left blank.
export function customerHeading(message: Message) {
  const clause = haveClause(message);

  return `Thanks, ${message.firstName}.${clause ? ` ${clause}` : ''}`;
}

// The plain-text part has no badge, so it never had the repetition the heading
// was fixing. This is here for parity: the two parts of a multipart message
// should say the same thing, and the text part is what gets indexed when
// someone searches their mail for the event months later.
export function customerOpening(message: Message) {
  const clause = haveClause(message);

  return `Thanks for getting in touch with Macaport.${
    clause ? ` ${clause}` : ''
  } ${nextStep(message.inquiryType ?? '')}`;
}

export function customerSubject(message: Message, id: string) {
  // An order number is a fact rather than a guess, and it is the thing someone
  // actually types into a mailbox search months later. Only used where the
  // enquiry is about an existing order: on the other paths it would name an
  // order that does not exist yet.
  const orderNumber = message.orderNumber?.trim();
  if (message.inquiryType === 'existing' && orderNumber) {
    return `We got your question about order #${orderNumber} [#${id}]`;
  }

  const subject = CUSTOMER_SUBJECTS[message.inquiryType ?? ''];

  return `${subject ?? 'We got your message'} [#${id}]`;
}

// One field, asked four different ways. Someone on the missed-deadline path
// answers "Which store did you miss?" and would otherwise get it back labelled
// "Organization", which reads like we filed their answer under the wrong
// question. Neutral enough to also make sense in the notification to Macaport.
const ORGANIZATION_LABELS: Record<string, string> = {
  apparel: 'Team or organization',
  'team-store': 'Organization or group',
  existing: 'Store name',
  'missed-deadline': 'Store missed',
};

// The contact form asks a different set of follow-up questions depending on
// what the lead is about, so the email only lists the ones that were answered.
// Anything blank is dropped rather than rendered as an empty row.
function inquiryDetails(input: EmailParams) {
  const rows: { label: string; value: string }[] = [
    {
      label: 'About',
      value: input.inquiryType ? inquiryLabel(input.inquiryType) : '',
    },
    {
      label: ORGANIZATION_LABELS[input.inquiryType ?? ''] ?? 'Organization',
      value: input.organization ?? '',
    },
    { label: 'Website', value: input.website ?? '' },
    { label: 'Order number', value: input.orderNumber ?? '' },
    { label: 'Event', value: input.eventName ?? '' },
    { label: 'Event type', value: input.eventType ?? '' },
    { label: 'Dates', value: input.eventDates ?? '' },
    // "Event times", not "Hours needed": the field asks when their day runs,
    // and calling it hours needed reads as hours Macaport agreed to be there.
    { label: 'Event times', value: input.eventHours ?? '' },
    { label: 'Venue', value: input.venue ?? '' },
    { label: 'Indoor or outdoor', value: input.venueSetting ?? '' },
    { label: 'Power on site', value: input.power ?? '' },
    { label: 'Schedule', value: input.schedule ?? '' },
    {
      label: 'Who it is for',
      value: joinLabels(AUDIENCE_OPTIONS, input.audience),
    },
    {
      label: 'Products',
      // "T-shirts (24), Hats (12)" — the quantity belongs beside the item it
      // counts, not in a separate total that has to be worked back out.
      value: (input.products ?? [])
        .map(id => {
          const quantity = input.quantities?.[id]?.trim();
          return quantity
            ? `${productLabel(id)} (${quantity})`
            : productLabel(id);
        })
        .join(', '),
    },
    {
      label: 'Also looking for',
      // Only when the checkbox that asks for it is still ticked. Unticking
      // "Something else" does not clear the text field, so this would otherwise
      // report an item the customer had already taken back off the list.
      value: (input.products ?? []).includes(OTHER_PRODUCT_ID)
        ? input.productOther ?? ''
        : '',
    },
    {
      label: 'Sizes to bring',
      value: joinLabels(SIZE_MIX_OPTIONS, input.sizeMix),
    },
    { label: 'Printed or embroidered', value: input.decoration ?? '' },
    { label: 'Artwork ready', value: input.artwork ?? '' },
    {
      label: 'Personalization',
      value: joinLabels(PERSONALIZATION_OPTIONS, input.personalization),
    },
    {
      label: 'Personalization detail',
      // Guarded the same way "Also looking for" is: unticking the box does not
      // clear the text behind it.
      value: (input.personalization ?? []).includes(OTHER_PRODUCT_ID)
        ? input.personalizationOther ?? ''
        : '',
    },
    { label: 'Fabric', value: joinLabels(FABRIC_OPTIONS, input.fabric) },
    { label: 'Garment colors', value: input.colors ?? '' },
    { label: 'Needed by', value: formatDateValue(input.neededBy) },
    { label: 'Pickup or shipping', value: input.delivery ?? '' },
    {
      label: 'Ship to',
      // Sits directly under the answer that reveals it on the form, so the
      // email reads in the order it was filled in — and is guarded the same way
      // "Also looking for" is. The field only appears once delivery says
      // shipped, but changing that answer back to pickup unmounts the input
      // without clearing what was typed into it. Ungated, an order being
      // collected in New London arrives carrying a shipping address, which is
      // the one row here capable of sending a box to the wrong place.
      value: input.delivery === SHIPPED_TO_ME ? input.shipToAddress ?? '' : '',
    },
    {
      label: 'How people get their orders',
      value: joinLabels(SHIPPING_OPTIONS, input.shipping),
    },
    {
      label:
        input.inquiryType === 'onsite' ? 'Expected attendance' : 'Group size',
      value: input.groupSize ?? '',
    },
    { label: 'Store opens', value: input.openTiming ?? '' },
    { label: 'Open for', value: input.storeDuration ?? '' },
  ];

  return rows.filter(row => row.value.trim() !== '');
}

function generateText(input: EmailParams) {
  const details = inquiryDetails(input)
    .map(row => `${row.label}: ${row.value}`)
    .join('\n');

  return `${contactSubject(input, input.id)}\n\nName: ${input.firstName} ${
    input.lastName
  }\nEmail: ${input.email}\nPhone: ${formatPhoneNumber(input.phone)}\n${
    details ? `\n${details}\n` : ''
  }\nMessage: ${
    input.message
  }\n\n---\nSent from the contact form at macaport.com/contact.\nReplying to this email goes straight to ${
    input.firstName
  } at ${input.email}.\n`;
}

// The shell (page colour, logo, card border and radius) is deliberately the
// same as the customer confirmation: it is the same company sending both, and
// a shared container costs the reader nothing. What differs is the content.
// This one is a work item, so it leads with what decides triage — what the
// enquiry is about, who sent it, and how to reach them — rather than opening
// with a greeting.
function shellHtml({
  title,
  preheader,
  body,
  footer,
}: {
  title: string;
  preheader: string;
  body: string;
  footer: string;
}) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="X-UA-Compatible" content="IE=edge"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(
    title
  )}</title></head><body style="margin:0;padding:0;background-color:${PAGE_BG};"><div style="display:none;font-size:1px;color:${PAGE_BG};line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(
    preheader
  )}</div><div style="background-color:${PAGE_BG};margin:0;padding:24px 0;width:100%;"><table role="presentation" border="0" align="center" cellpadding="0" cellspacing="0" width="100%"><tbody><tr><td align="center"><div style="margin:0 auto;padding:8px 0 24px;"><img alt="Macaport" src="${LOGO_URL}" width="${Math.round(
    44 * LOGO_RATIO
  )}" height="44" style="display:block;border:0;outline:none;text-decoration:none;height:44px;width:auto;" /></div></td></tr></tbody></table><div style="margin:0 auto;max-width:600px;width:100%;padding:0 16px;box-sizing:border-box;"><table role="presentation" width="100%" align="center" border="0" cellpadding="0" cellspacing="0"><tbody><tr><td width="100%" align="left" valign="top" bgcolor="#FFFFFF" style="background-color:#FFFFFF;border:1px solid ${BORDER};border-radius:12px;box-sizing:border-box;padding:28px 24px 28px;">${body}</td></tr></tbody></table><table role="presentation" width="100%" align="center" border="0" cellpadding="0" cellspacing="0"><tbody><tr><td align="center" style="padding:24px 8px 32px;">${footer}</td></tr></tbody></table></div></div></body></html>`;
}

const footerLine = (content: string, last = false) =>
  `<p style="margin:0 0 ${
    last ? '0' : '10px'
  };color:#a1a1a1;font-family:${FONT};font-size:12px;line-height:1.5;text-align:center;">${content}</p>`;

export function generateHtml(input: EmailParams) {
  const name = `${input.firstName} ${input.lastName}`.trim();
  // "About" becomes the heading and "Needed by" the deadline line, so neither
  // is repeated in the rows below.
  // Whichever date was hoisted into the callout comes out of the rows, so it
  // is stated once rather than twice.
  const hoisted = input.inquiryType === 'onsite' ? 'Dates' : 'Needed by';
  const details = inquiryDetails(input).filter(
    row => row.label !== 'About' && row.label !== hoisted
  );

  // Tappable on a phone, which is where these get read first. The reply-to on
  // this message is already the sender, but a forwarded copy loses that.
  const contactRows = [
    summaryRowHtml('Name', escapeHtml(name)),
    summaryRowHtml(
      'Email',
      `<a href="mailto:${escapeHtml(
        input.email
      )}" style="color:#0d6b2b;text-decoration:underline;">${escapeHtml(
        input.email
      )}</a>`
    ),
    summaryRowHtml(
      'Phone',
      `<a href="tel:${escapeHtml(
        input.phone.replace(/[^\d]/g, '')
      )}" style="color:#0d6b2b;text-decoration:underline;">${escapeHtml(
        input.phone
      )}</a>`,
      true
    ),
  ].join('');

  const detailRows = [
    ...details.map(row => summaryRowHtml(row.label, escapeHtml(row.value))),
    summaryRowHtml('Message', escapeMultiline(input.message), true),
  ].join('');

  // The date is what decides whether this waits until Monday, so it is hoisted
  // out of the rows rather than sitting tenth in a list. Pulled from the rows
  // above too, so it is stated once.
  //
  // "Date requested", not "Needed by": this is what the customer asked for, and
  // nobody has agreed to it yet. In a bordered callout at the top of the email,
  // "Needed by" reads like a commitment Macaport has already made.
  // An event's own dates are the same kind of fact as a deadline and decide
  // the enquiry just as hard, so the onsite path hoists those instead. Labelled
  // as dates rather than a request: the event is on those days whether or not
  // Macaport is there.
  const isOnsite = input.inquiryType === 'onsite';
  const dateLabel = isOnsite ? 'Event dates' : 'Date requested';
  const dateValue = isOnsite
    ? input.eventDates ?? ''
    : formatDateValue(input.neededBy);

  const deadline = dateValue.trim()
    ? `<p style="margin:16px 0 0;padding:10px 14px;color:#171717;background-color:#fafafa;border:1px solid ${BORDER};border-radius:8px;font-family:${FONT};font-size:14px;line-height:1.5;"><span style="color:#737373;">${dateLabel}</span> &nbsp;<b>${escapeHtml(
        dateValue
      )}</b></p>`
    : '';

  const body = `${eyebrow(
    'Contact form',
    0
  )}<h1 style="margin:6px 0 0;color:#171717;font-family:${FONT};font-size:22px;line-height:1.25;font-weight:700;letter-spacing:-0.01em;">${escapeHtml(
    adminHeading(input.inquiryType)
  )}</h1>${metaLine(input.id, input.date)}${deadline}${divider(
    24
  )}${sectionHeading('Who sent it', 20)}${table(contactRows)}${sectionHeading(
    'What they asked for',
    22
  )}${table(detailRows)}`;

  // Two things an employee cannot see from the message itself: where it came
  // from, and that hitting reply answers the customer rather than the office.
  const footer = [
    footerLine(
      `Sent from the contact form at <a href="https://www.macaport.com/contact" style="color:#737373;text-decoration:underline;">macaport.com/contact</a>.`
    ),
    footerLine(
      `Replying to this email goes straight to ${escapeHtml(
        input.firstName
      )} at ${escapeHtml(input.email)}.`,
      true
    ),
  ].join('');

  return shellHtml({
    title: contactSubject(input, input.id),
    preheader: [adminHeading(input.inquiryType), name, input.phone]
      .filter(Boolean)
      .join(' \u00b7 '),
    body,
    footer,
  });
}

// Sent to the customer, not to Macaport. Its jobs, in order: prove the address
// they typed actually works, give them a durable copy of what they sent, and
// give them somewhere to reply if anything is wrong — so a correction lands in
// the same thread instead of arriving as a second, competing enquiry.
export function generateCustomerConfirmationEmail(
  message: Message,
  id: string,
  date: string
) {
  const input: EmailParams = {
    ...message,
    phone: formatPhoneNumber(message.phone),
    id,
    date,
  };
  const details = inquiryDetails(input);

  const summary = [
    `Name: ${input.firstName} ${input.lastName}`.trim(),
    `Email: ${input.email}`,
    `Phone: ${input.phone}`,
    ...details.map(row => `${row.label}: ${row.value}`),
  ].join('\n');

  const note = confirmationNote(input.inquiryType ?? '');

  const text = `Hi ${input.firstName},\n\n${customerOpening(message)}\n${
    note ? `\n${note}\n` : ''
  }\nHere is what you sent us on ${date} (reference #${id}):\n\n${
    summary ? `${summary}\n\n` : ''
  }Message: ${
    input.message
  }\n\nIf anything above is wrong, just reply to this email and it will reach us.\n\n---\nYou are receiving this because you sent a message through macaport.com/contact. It is not a marketing email, so there is nothing to unsubscribe from.\n\nmacaport.com | Privacy policy: macaport.com/privacy-policy | support@macaport.com\n${MACAPORT_ADDRESS}\n(c) ${new Date().getFullYear()} Macaport LLC. All rights reserved.\n`;

  // Their own contact details lead the echo. A transposed digit passes phone
  // validation, and this is the only place they can catch it — without these
  // rows "what you sent" is not actually what they sent.
  const rows = [
    summaryRowHtml(
      'Name',
      escapeHtml(`${input.firstName} ${input.lastName}`.trim())
    ),
    summaryRowHtml('Email', escapeHtml(input.email)),
    summaryRowHtml('Phone', escapeHtml(input.phone)),
    ...details.map(row => summaryRowHtml(row.label, escapeHtml(row.value))),
    summaryRowHtml('Message', escapeMultiline(input.message), true),
  ].join('');

  const noteHtml = note
    ? `<p style="margin:20px 0 0;padding:14px 16px;color:#171717;background-color:#f1f7f3;border:1px solid ${BORDER_BRAND};border-radius:10px;font-family:${FONT};font-size:14px;line-height:1.55;">${escapeHtml(
        note
      )}</p>`
    : '';

  // Same header shape as the notification: title, then reference and when it
  // arrived, then a rule. Without it the greeting ran straight into the list of
  // answers with nothing marking where one ended and the other began.
  // Three elements, one job each: the badge names what kind of enquiry
  // arrived, the heading names theirs, the line under it says what happens
  // next. It used to open "Message received" and then "We got your message",
  // which is the same sentence twice and identical on all seven paths.
  const body = `${badge(
    badgeLabel(input.inquiryType)
  )}<h1 style="margin:0;color:#171717;font-family:${FONT};font-size:22px;line-height:1.25;font-weight:700;letter-spacing:-0.01em;">${escapeHtml(
    customerHeading(message)
  )}</h1><p style="margin:10px 0 0;color:#737373;font-family:${FONT};font-size:15px;line-height:1.6;">${escapeHtml(
    nextStep(input.inquiryType ?? '')
  )}</p>${metaLine(id, date)}${noteHtml}${divider(24)}${sectionHeading(
    'What you sent',
    20
  )}${table(
    rows
  )}<p style="margin:22px 0 0;padding:14px 16px;color:#737373;background-color:#fafafa;border:1px solid ${BORDER};border-radius:10px;font-family:${FONT};font-size:13px;line-height:1.55;">If anything above is wrong, reply to this email and it will reach us.</p>`;

  const footer = [
    footerLine(
      `You are receiving this because you sent a message through <a href="https://www.macaport.com/contact" style="color:#737373;text-decoration:underline;">macaport.com/contact</a>. It is not a marketing email, so there is nothing to unsubscribe from.`
    ),
    footerLine(
      `<a href="https://www.macaport.com" style="color:#737373;text-decoration:underline;">macaport.com</a> &nbsp;&middot;&nbsp; <a href="https://www.macaport.com/privacy-policy" style="color:#737373;text-decoration:underline;">Privacy policy</a> &nbsp;&middot;&nbsp; <a href="mailto:support@macaport.com" style="color:#737373;text-decoration:underline;">support@macaport.com</a>`
    ),
    footerLine(MACAPORT_ADDRESS),
    footerLine(
      `&copy; ${new Date().getFullYear()} Macaport LLC. All rights reserved.`,
      true
    ),
  ].join('');

  const html = shellHtml({
    title: 'We got your message',
    preheader: `${nextStep(input.inquiryType ?? '')} Reference #${id}.`,
    body,
    footer,
  });

  return { text, html };
}

export function generateContactFormEmail(
  message: Message,
  id: string,
  date: string
) {
  const phone = formatPhoneNumber(message.phone);
  const text = generateText({ ...message, phone, id, date });
  const html = generateHtml({ ...message, phone, id, date });

  return { text, html };
}

// The pieces below are the ones the dashboard's refund email is built from
// (macaport-admin-dashboard utils/emailLayout.ts and utils/refundEmail.ts),
// so the receipt a customer gets when they order and the note they get when
// they are refunded read as two emails from the same company. Change one and
// the other should follow.
const SUPPORT_EMAIL = 'support@macaport.com';

const heading = (text: string) =>
  `<h1 style="margin:0;color:#171717;font-family:${FONT};font-size:22px;line-height:1.25;font-weight:700;letter-spacing:-0.01em;">${text}</h1>`;

const lede = (text: string) =>
  `<p style="margin:10px 0 0;color:#737373;font-family:${FONT};font-size:15px;line-height:1.6;">${text}</p>`;

const noteBox = (text: string, top = 22) =>
  `<p style="margin:${top}px 0 0;padding:14px 16px;color:#737373;background-color:#fafafa;border:1px solid ${BORDER};border-radius:10px;font-family:${FONT};font-size:13px;line-height:1.55;">${text}</p>`;

// The small capitals above a value.
const labelHtml = (text: string) =>
  `<div style="margin:0;color:#737373;font-family:${FONT};font-size:12px;line-height:1.4;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;">${escapeHtml(
    text
  )}</div>`;

const footerLink = (href: string, text: string) =>
  `<a href="${href}" style="color:#737373;text-decoration:underline;">${text}</a>`;

// A label and the lines under it: who ordered, where it is going. The lines
// are inserted as they are, so callers escape them.
// Every block after the first sits under a hairline, the same rule the item
// rows use, so the sections read as sections and not as one run of text.
const detailBlock = (label: string, lines: string[], rule = true) =>
  `<div style="margin:${
    rule
      ? `20px 0 0;padding:18px 0 0;border-top:1px solid ${BORDER_SOFT}`
      : '24px 0 0'
  };">${labelHtml(
    label
  )}<div style="margin:6px 0 0;color:#171717;font-family:${FONT};font-size:15px;line-height:1.55;">${lines.join(
    '<br />'
  )}</div></div>`;

// A grey box with a rule round it, for the figures that matter most.
const box = (rows: string, top: number) =>
  `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#fafafa" style="margin:${top}px 0 0;border-collapse:separate;background-color:#fafafa;border:1px solid ${BORDER};border-radius:10px;"><tbody>${rows}</tbody></table>`;

const money = (cents: number) => formatToMoney(cents, true);

// What was printed on an item for this customer, a line each: "Name: Smith
// (back)". Two hoodies with different names on them are different items to
// the customer, so the receipt says which is which.
function personalizationLines(
  item: Pick<Order['items'][number], 'personalizationAddons'>
): string[] {
  const lines: string[] = [];
  for (const addon of item.personalizationAddons ?? []) {
    for (const part of [addon, ...(addon.subItems ?? [])]) {
      const value = String(part.value ?? '').trim();
      if (!value) continue;
      const where = String(part.location ?? '')
        .trim()
        .toLowerCase();
      lines.push(`${part.addon}: ${value}${where ? ` (${where})` : ''}`);
    }
  }
  return lines;
}

type ReceiptItem = {
  name: string;
  detail: string;
  // Personalization, then any benefit that changed this line's price, then
  // the reason a free item can still cost something.
  notes: string[];
  quantity: number;
  total: number;
};

// The lines of the order as the confirmation page shows them: what was
// bought, in which colour and size, what was printed on it, and what the
// line came to after a free item.
function receiptItems(order: Order): ReceiptItem[] {
  const lineAdjustments = orderAdjustments(order).filter(a => a.lineId);

  return (order.items ?? []).map(item => {
    const adjustments = lineAdjustments.filter(a => a.lineId === item.id);
    const total = item.itemTotal ?? item.price * item.quantity;
    return {
      name: item.name,
      detail: [item.sku?.color?.label, item.sku?.size?.label]
        .filter(Boolean)
        .join(' · '),
      notes: [
        ...personalizationLines(item),
        ...adjustments.map(a => a.label),
        ...(needsFreeItemNote(total, adjustments, item.quantity)
          ? [FREE_ITEM_NOTE]
          : []),
      ],
      quantity: item.quantity,
      total,
    };
  });
}

// How the order reaches the customer, in a few words, for the box at the top.
// The section further down has the address and the rest.
function receiptDelivery(order: Order) {
  if (order.shippingMethod === 'Direct') return 'Ships to your address';
  if (order.shippingMethod === 'Store Pickup') {
    return 'Pickup at Macaport, New London';
  }
  if (order.shippingMethod === 'Primary') {
    return 'Ships to your store organizer';
  }
  return '';
}

// Where the order is going, in the words each shipping method has always
// used.
function receiptShipping(order: Order): { label: string; lines: string[] } {
  if (order.shippingMethod === 'Primary') {
    return {
      label: 'Order pickup',
      lines: [
        'Your order will be shipped to the organizer of this store. Please contact them for pickup information.',
      ],
    };
  }
  if (order.shippingMethod === 'Store Pickup') {
    return {
      label: 'Order pickup',
      lines: [
        "You selected to pick up your order at our store. We'll let you know when your order is ready. Our address is:",
        '3080 Frederick Farm Ln. Suite 101',
        'New London, WI 54961',
      ],
    };
  }
  if (order.shippingMethod === 'Direct') {
    const address = order.shippingAddress;
    return {
      label: 'Shipping address',
      lines: [
        `${order.customer.firstName} ${order.customer.lastName}`.trim(),
        `${address?.street ?? ''} ${address?.street2 ?? ''}`.trim(),
        `${address?.city ?? ''}, ${address?.state ?? ''} ${
          address?.zipcode ?? ''
        }`.trim(),
      ].filter(Boolean),
    };
  }
  return { label: '', lines: [] };
}

// How the order adds up, a row each, in the order the pipeline applied them:
// what changed the price sits above the tax it changed, and what paid toward
// the bill sits below the shipping it paid for.
function receiptTotals(order: Order) {
  const split = splitAdjustments(orderAdjustments(order));
  const adjustment = (a: { label: string; amount: number }) => ({
    label: a.label,
    value: `-${money(-a.amount)}`,
  });

  return [
    { label: 'Subtotal', value: money(order.summary.subtotal) },
    ...split.beforeTax.map(adjustment),
    { label: 'Sales Tax', value: money(order.summary.salesTax) },
    { label: 'Shipping', value: money(order.summary.shipping) },
    ...split.afterShipping.map(adjustment),
    { label: 'Total', value: money(order.summary.total), total: true },
  ] as Array<{ label: string; value: string; total?: boolean }>;
}

// "December 7, 2026 at 1:42 PM CST". In Macaport's own time zone, and
// saying so, since the customer may not be in it. The receipt goes out as
// the order is placed, so an order without a usable timestamp is dated now.
function placedAt(order: Order) {
  const created = order.createdAt ? new Date(order.createdAt) : new Date();
  const date = Number.isNaN(created.getTime()) ? new Date() : created;
  const day = date.toLocaleDateString('en-US', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const time = date.toLocaleTimeString('en-US', {
    timeZone: 'America/Chicago',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
  // Newer runtimes put a narrow no-break space before AM and PM.
  return `${day} at ${time.replace(/\s+/g, ' ')}`;
}

const orderLink = (order: Order, baseUrl: string) =>
  `${baseUrl}/store/${encodeURIComponent(
    order.store.id
  )}/order-confirmation?orderId=${encodeURIComponent(order.orderId)}`;

function generateReceiptText(
  order: Order,
  baseUrl: string,
  allowance?: number
) {
  const items = receiptItems(order);
  const shipping = receiptShipping(order);
  const use = summarizeBenefitUse(order, allowance);

  const lines = [
    `Hi ${order.customer.firstName},`,
    '',
    `This is confirmation for your ${order.store.name} order on macaport.com.`,
    '',
    `Order #: ${order.orderId}`,
    `Store: ${order.store.name}`,
    `Placed: ${placedAt(order)}`,
    ...(receiptDelivery(order) ? [`Delivery: ${receiptDelivery(order)}`] : []),
    ...(order.group ? [`Group: ${order.group}`] : []),
    `Name: ${order.customer.firstName} ${order.customer.lastName}`,
    `Email: ${order.customer.email}`,
    `Phone: ${formatPhoneNumber(order.customer.phone)}`,
    '',
  ];
  if (shipping.lines.length > 0) {
    lines.push(`${shipping.label}:`, ...shipping.lines, '');
  }
  if (items.length > 0) {
    lines.push('Order items:');
    for (const item of items) {
      lines.push(
        `- ${[item.name, item.detail, ...item.notes]
          .filter(Boolean)
          .join(', ')}, qty ${item.quantity}: ${money(item.total)}`
      );
    }
    lines.push('');
  }
  lines.push('Order Summary Link:', orderLink(order, baseUrl), '');
  for (const row of receiptTotals(order)) {
    lines.push(`${row.label}: ${row.value}`);
  }
  if (use) {
    lines.push(
      '',
      use.label,
      `Used on this order: ${use.used}`,
      `Remaining: ${use.remaining}`
    );
  }
  lines.push(
    '',
    `If you have any questions about your payment or order, reply to this email, or write to ${SUPPORT_EMAIL}.`,
    '',
    'Macaport',
    MACAPORT_ADDRESS
  );

  return lines.join('\n');
}

function generateReceiptHtml(
  order: Order,
  baseUrl: string,
  allowance?: number
) {
  const store = storePhrase(order.store.name);
  const firstName = (order.customer.firstName ?? '').trim();
  const link = escapeHtml(orderLink(order, baseUrl));
  const cell = `font-family:${FONT};line-height:1.45;`;

  // The two things a customer looks this email up for, side by side in one
  // box. Smaller than the refund email's amount on purpose: that email is
  // about one figure, and here the total is set out in full further down.
  // Which store and when sit under them as a label and a value each, set
  // to either edge like the rows of the summary, so the box is filled across
  // on a wide screen and still reads on a narrow one.
  const leadCell = (label: string, value: string, align: 'left' | 'right') =>
    `<td valign="top" align="${align}" style="padding:14px 18px;text-align:${align};">${labelHtml(
      label
    )}<div style="margin:3px 0 0;color:#171717;font-family:${FONT};font-size:17px;line-height:1.35;font-weight:700;letter-spacing:-0.01em;">${escapeHtml(
      value
    )}</div></td>`;
  // The value is inserted as it is, so callers escape it.
  const leadRow = (label: string, value: string) =>
    `<tr><td valign="top" style="padding:3px 12px 3px 0;color:#737373;${cell}font-size:13px;white-space:nowrap;">${escapeHtml(
      label
    )}</td><td valign="top" align="right" style="padding:3px 0;color:#171717;${cell}font-size:13px;text-align:right;">${value}</td></tr>`;
  // On a phone the date and time do not fit on one line. Held together, the
  // time moves down whole, and the zone is not left on a line by itself.
  const placedHtml = escapeHtml(placedAt(order)).replace(
    / at (.+)$/,
    (_, time: string) => ` <span style="white-space:nowrap;">at ${time}</span>`
  );
  const delivery = receiptDelivery(order);
  const leadHtml = box(
    `<tr>${leadCell('Order number', `#${order.orderId}`, 'left')}${leadCell(
      'Order total',
      money(order.summary.total),
      'right'
    )}</tr><tr><td colspan="2" style="padding:9px 18px 10px;border-top:1px solid ${BORDER_SOFT};">${table(
      leadRow('Store', escapeHtml(order.store.name.trim())) +
        leadRow('Placed', placedHtml) +
        (delivery ? leadRow('Delivery', escapeHtml(delivery)) : '')
    )}</td></tr>`,
    20
  );

  const contactHtml = detailBlock(
    'Your details',
    [
      `${order.customer.firstName} ${order.customer.lastName}`.trim(),
      order.customer.email,
      formatPhoneNumber(order.customer.phone),
      // One word is not a section, so the group is a line of these details.
      order.group ? `Group: ${order.group}` : '',
    ]
      .filter(Boolean)
      .map(escapeHtml),
    false
  );

  const shipping = receiptShipping(order);
  const shippingHtml =
    shipping.lines.length > 0
      ? detailBlock(shipping.label, shipping.lines.map(escapeHtml))
      : '';

  // One row an item: what it is on the left with everything that tells it
  // apart under it, what it came to on the right over how many there were.
  const items = receiptItems(order);
  const small = (text: string) =>
    `<br /><span style="color:#737373;font-size:13px;">${escapeHtml(
      text
    )}</span>`;
  const itemsHtml =
    items.length > 0
      ? `<div style="margin:24px 0 0;">${labelHtml(
          items.length === 1 ? 'Order item' : 'Order items'
        )}</div><div style="margin:8px 0 0;">${table(
          items
            .map((item, n) => {
              const edge = `border-top:1px solid ${BORDER_SOFT};${
                n === items.length - 1
                  ? `border-bottom:1px solid ${BORDER_SOFT};`
                  : ''
              }`;
              return `<tr><td valign="top" style="padding:12px 12px 12px 0;${edge}color:#171717;${cell}font-size:15px;"><span style="font-weight:600;">${escapeHtml(
                item.name
              )}</span>${item.detail ? small(item.detail) : ''}${item.notes
                .map(small)
                .join(
                  ''
                )}</td><td valign="top" align="right" style="padding:12px 0;${edge}color:#171717;${cell}font-size:15px;white-space:nowrap;">${money(
                item.total
              )}${small(`Qty ${item.quantity}`)}</td></tr>`;
            })
            .join('')
        )}</div>`
      : '';

  // The full order, with product photos, lives on the site. Full width at
  // every size: it is the only action here, and doing that for phones alone
  // would take a media query, which the shell does without.
  const buttonHtml = `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:24px 0 0;border-collapse:separate;"><tbody><tr><td align="center" bgcolor="#0d6b2b" style="background-color:#0d6b2b;border-radius:8px;"><a href="${link}" style="display:block;padding:12px 20px;text-align:center;color:#ffffff;font-family:${FONT};font-size:14px;line-height:1.4;font-weight:600;text-decoration:none;">View your order</a></td></tr></tbody></table>`;

  // How it adds up. A box of its own with no rules between its lines, like
  // the sums at the foot of a receipt, so it does not read as a second list
  // of items.
  const rows = receiptTotals(order);
  const totalsHtml = table(
    rows
      .map((row, n) => {
        // The total sits under a rule, with room above and below it.
        const top = row.total ? 10 : 4;
        const bottom = rows[n + 1]?.total ? 10 : row.total ? 6 : 4;
        const rule = row.total ? `border-top:1px solid ${BORDER};` : '';
        const size = row.total ? 15 : 14;
        const weight = row.total ? 'font-weight:700;' : '';
        return `<tr><td valign="top" style="padding:${top}px 12px ${bottom}px 0;${rule}color:${
          row.total ? '#171717' : '#525252'
        };${cell}font-size:${size}px;${weight}">${escapeHtml(
          row.label === 'Sales Tax' ? 'Sales tax' : row.label
        )}</td><td valign="top" align="right" style="padding:${top}px 0 ${bottom}px;${rule}color:#171717;${cell}font-size:${size}px;white-space:nowrap;${weight}">${escapeHtml(
          row.value
        )}</td></tr>`;
      })
      .join('')
  );

  // What the order drew on and what the member has left, under the total it
  // helped pay, in the smaller type the refund email gives the parts of a
  // total.
  const use = summarizeBenefitUse(order, allowance);
  const benefitRow = (label: string, value: string) =>
    `<tr><td valign="top" style="padding:2px 12px 2px 0;color:#737373;${cell}font-size:13px;">${escapeHtml(
      label
    )}</td><td valign="top" align="right" style="padding:2px 0;color:#171717;${cell}font-size:13px;white-space:nowrap;">${escapeHtml(
      value
    )}</td></tr>`;
  const useHtml = use
    ? `<tr><td style="padding:12px 18px 12px;border-top:1px solid ${BORDER_SOFT};">${labelHtml(
        use.label
      )}<div style="margin:6px 0 0;">${table(
        benefitRow('Used on this order', use.used) +
          benefitRow('Remaining', use.remaining)
      )}</div></td></tr>`
    : '';

  const summaryHtml = box(
    `<tr><td style="padding:14px 18px 12px;">${labelHtml(
      'Order summary'
    )}<div style="margin:8px 0 0;">${totalsHtml}</div></td></tr>${useHtml}`,
    28
  );

  const body = `${heading('Thanks for your order')}${lede(
    `${
      firstName ? `Hi ${escapeHtml(firstName)}, this` : 'This'
    } is confirmation for your order from the ${escapeHtml(
      store
    )} on macaport.com.`
  )}${leadHtml}${contactHtml}${shippingHtml}${itemsHtml}${summaryHtml}${buttonHtml}${noteBox(
    `Questions about your payment or order? Reply to this email, or write to <a href="mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
      `Order Inquiry [Order #${order.orderId}]`
    )}" style="color:#737373;">${SUPPORT_EMAIL}</a>.`,
    24
  )}`;

  const footer = [
    footerLine(
      `You are receiving this because you made a purchase from the ${escapeHtml(
        store
      )} at macaport.com. ${footerLink(
        link,
        'View your order in the web browser'
      )}.`
    ),
    footerLine(
      `${footerLink(
        'https://www.macaport.com',
        'macaport.com'
      )} &nbsp;&middot;&nbsp; ${footerLink(
        'https://www.macaport.com/privacy-policy',
        'Privacy policy'
      )}`
    ),
    footerLine(MACAPORT_ADDRESS),
    footerLine(
      `&copy; ${new Date().getFullYear()} Macaport LLC. All rights reserved.`,
      true
    ),
  ].join('');

  return shellHtml({
    title: `${order.store.name} | Macaport`,
    preheader: `Order #${
      order.orderId
    } from the ${store} is confirmed. Total ${money(order.summary.total)}.`,
    body,
    footer,
  });
}

// "Your Wildcats Booster Club store order #WLD-48213 is confirmed". The
// store is named because the subject is all an inbox list shows, and a
// parent with children on two teams gets two of these. It reads like the
// refund email's subject, so the two sit together in a search.
//
// Whitespace is collapsed first: a subject header cannot contain a line
// break, and a store's name is typed by whoever set the store up.
export function receiptSubject(order: Order) {
  const oneLine = (value: string) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();

  return `Your ${storePhrase(oneLine(order.store.name))} order #${oneLine(
    order.orderId
  )} is confirmed`;
}

// baseUrl is where the links in the receipt point: the public site in
// production, the preview or the local server elsewhere.
// `allowance` is what the member started with, passed in by submit-order,
// which already holds the benefit. Omitted, the receipt shows the balance
// on its own rather than against the allowance.
export function generateReceiptEmail(
  order: Order,
  baseUrl = siteBaseUrl(),
  allowance?: number
) {
  const text = generateReceiptText(order, baseUrl, allowance);
  const html = generateReceiptHtml(order, baseUrl, allowance);
  return { text, html };
}

// The one-time code email, in the same shell and voice as the contact
// confirmation. Everything the reader needs is above the fold: what it is,
// where to type it, the code itself, and when it dies. The security lines
// are the two every sign-in code email carries: never share it, and if you
// did not ask for it, do nothing. Nothing else is a disclaimer worth having
// in an email someone opens for six digits.
export function generateCodeEmailHtml({
  code,
  storeName,
  benefitName,
  expiresAt,
  resent,
}: {
  code: string;
  storeName: string;
  benefitName: string;
  expiresAt: number;
  resent: boolean;
}) {
  const minutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60000));
  const expiry = `${minutes} minute${minutes === 1 ? '' : 's'}`;

  const resentHtml = resent
    ? `<p style="margin:20px 0 0;padding:14px 16px;color:#171717;background-color:#f1f7f3;border:1px solid ${BORDER_BRAND};border-radius:10px;font-family:${FONT};font-size:14px;line-height:1.55;">You asked for this more than once. Every copy carries the same code, so any of them will work.</p>`
    : '';

  const body = `<h1 style="margin:0;color:#171717;font-family:${FONT};font-size:22px;line-height:1.25;font-weight:700;letter-spacing:-0.01em;">Your sign-in code</h1><p style="margin:10px 0 0;color:#737373;font-family:${FONT};font-size:15px;line-height:1.6;">Enter it on the ${escapeHtml(
    storePhrase(storeName)
  )} to activate your ${escapeHtml(
    benefitName
  )}. It expires in ${expiry}.</p><div style="margin:24px 0 0;padding:22px 16px;text-align:center;background-color:#fafafa;border:1px solid ${BORDER};border-radius:10px;"><span style="display:inline-block;color:#171717;font-family:${FONT};font-size:34px;line-height:1;font-weight:700;letter-spacing:0.28em;">${escapeHtml(
    code
  )}</span></div>${resentHtml}<p style="margin:22px 0 0;padding:14px 16px;color:#737373;background-color:#fafafa;border:1px solid ${BORDER};border-radius:10px;font-family:${FONT};font-size:13px;line-height:1.55;">Never share this code. Macaport will never ask you for it. If you did not request it, you can ignore this email: nothing happens without the code.</p>`;

  const footer = [
    footerLine(
      `You are receiving this because this address was entered on the ${escapeHtml(
        storePhrase(storeName)
      )} at <a href="https://www.macaport.com" style="color:#737373;text-decoration:underline;">macaport.com</a>. It is not a marketing email, so there is nothing to unsubscribe from.`
    ),
    footerLine(
      `<a href="https://www.macaport.com" style="color:#737373;text-decoration:underline;">macaport.com</a> &nbsp;&middot;&nbsp; <a href="https://www.macaport.com/privacy-policy" style="color:#737373;text-decoration:underline;">Privacy policy</a> &nbsp;&middot;&nbsp; <a href="mailto:support@macaport.com" style="color:#737373;text-decoration:underline;">support@macaport.com</a>`
    ),
    footerLine(MACAPORT_ADDRESS),
    footerLine(
      `&copy; ${new Date().getFullYear()} Macaport LLC. All rights reserved.`,
      true
    ),
  ].join('');

  return shellHtml({
    title: 'Your sign-in code',
    preheader: `${code} is your code for the ${storePhrase(
      storeName
    )}. It expires in ${expiry}.`,
    body,
    footer,
  });
}
