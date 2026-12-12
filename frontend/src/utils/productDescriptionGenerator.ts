import type { VariationAttribute } from '../types';

export type DescriptionTone = 'premium' | 'concise' | 'boutique';

export interface ProductDescriptionInput {
  name: string;
  brand?: string;
  productType?: string;
  categoryId?: string;
  categoryName?: string;
  subcategoryId?: string;
  subcategoryName?: string;
  existingNote?: string;
  variationAttributes?: VariationAttribute[];
  shippingWeightGrams?: string;
  fssaiNumber?: string;
  bestBeforeDate?: string;
  shopName?: string;
  tone?: DescriptionTone;
}

function toTitleCase(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      if (/^[A-Z0-9]{2,}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

type DomainKind =
  | 'footwear'
  | 'jewellery'
  | 'apparel'
  | 'food'
  | 'beauty'
  | 'electronics'
  | 'home'
  | 'stationery'
  | 'general';

function detectDomain(input: ProductDescriptionInput): DomainKind {
  const haystack = [
    input.categoryId,
    input.categoryName,
    input.subcategoryId,
    input.subcategoryName,
    input.productType,
    input.name,
    input.existingNote,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\b(boot|boots|shoe|shoes|sandal|heel|heels|sneaker|loafer|slipper|chappal|mojri|jutti|footwear|clog|wedge)\b/.test(haystack)) {
    return 'footwear';
  }
  if (/\b(bangle|bangles|necklace|earring|jhumka|ring|bracelet|anklet|payal|jewellery|jewelry|pendant|mangalsutra|pearl|kundan)\b/.test(haystack)) {
    return 'jewellery';
  }
  if (/\b(saree|sari|kurti|kurta|dupatta|lehenga|dress|shirt|t-shirt|tshirt|jeans|trouser|pant|top|jacket|hoodie|sweater|scarf|stole|shawl|clothing|fashion|apparel|handbag|clutch|purse|bag)\b/.test(haystack)) {
    return 'apparel';
  }
  if (/\b(food|grocery|groceries|snack|namkeen|papad|pickle|achar|honey|spice|masala|rice|dal|pulse|grain|tea|coffee|chocolate|biscuit|sweet|mithai|oats|oil|ghee|flour|atta|dairy|beverage)\b/.test(haystack)) {
    return 'food';
  }
  if (/\b(soap|shampoo|cream|lotion|serum|facewash|oil|perfume|fragrance|attar|cosmetic|beauty|skincare|haircare|makeup|lipstick|kajal|multani|aloe|ubtan|personal.?care)\b/.test(haystack)) {
    return 'beauty';
  }
  if (/\b(earbud|headphone|charger|cable|adapter|powerbank|speaker|watch|smartwatch|phone|mobile|tablet|laptop|mouse|keyboard|electronic|appliance|led|bulb|trimm|mixer|iron)\b/.test(haystack)) {
    return 'electronics';
  }
  if (/\b(home|kitchen|decor|diya|lamp|cushion|curtain|bedsheet|towel|basket|tokri|bottle|flask|tiffin|container|cookware|utensil|plate|bowl|mug|cup|vase|planter|storage|tool)\b/.test(haystack)) {
    return 'home';
  }
  if (/\b(book|notebook|diary|pen|pencil|stationery|register|sketch|art|craft|folder|file|office|school)\b/.test(haystack)) {
    return 'stationery';
  }
  return 'general';
}

function extractUserKeywords(existingNote?: string, productName?: string): string {
  const clean = (existingNote || '').trim();
  if (!clean) return '';
  // If user already wrote a multi-line structured description (from previous generation), don't treat it as raw hint
  if (clean.includes('•') || clean.includes('Key Highlights') || clean.length > 140) return '';
  if (productName && clean.toLowerCase() === productName.trim().toLowerCase()) return '';
  return clean.replace(/\s+/g, ' ');
}

function formatVariantSummaryLines(attrs?: VariationAttribute[]): string[] {
  if (!attrs?.length) return [];
  return attrs
    .map((a) => {
      const vals = a.values.map((v) => v.trim()).filter(Boolean);
      if (!a.name.trim() || !vals.length) return '';
      return `• ${toTitleCase(a.name)}: ${vals.join(', ')}`;
    })
    .filter(Boolean);
}

const DOMAIN_CONTENT: Record<
  DomainKind,
  {
    openings: Record<DescriptionTone, (title: string, brandPart: string, hintPart: string) => string>;
    highlights: string[];
    care: string;
    inBox: (title: string) => string;
  }
> = {
  footwear: {
    openings: {
      premium: (title, brandPart, hintPart) =>
        `Step out in effortless style and all-day comfort with ${title}${brandPart}.${hintPart} Crafted with attention to fit, durability, and everyday elegance, this pair transitions seamlessly from daily wear to casual outings and special occasions.`,
      concise: (title, brandPart, hintPart) =>
        `${title}${brandPart} — stylish, comfortable, and built for everyday wear.${hintPart} Designed for a secure fit with a sturdy anti-slip sole and clean modern finish.`,
      boutique: (title, brandPart, hintPart) =>
        `Elevate your footwear collection with ${title}${brandPart}.${hintPart} Thoughtfully selected for comfort, neat craftsmanship, and versatile pairing with ethnic, western, and everyday outfits.`,
    },
    highlights: [
      'Cushioned footbed designed for comfortable all-day walking',
      'Sturdy, slip-resistant outsole for confident grip on varied surfaces',
      'Clean, versatile styling that pairs easily with casual, office, or festive outfits',
      'Quality-checked local retail finish for dependable long-term wear',
    ],
    care: 'Wipe gently with a soft dry or slightly damp cloth after use. Air dry in shade away from direct heat and store in a cool, dry place.',
    inBox: (title) => `1 Pair of ${title}`,
  },
  jewellery: {
    openings: {
      premium: (title, brandPart, hintPart) =>
        `Add timeless grace to every look with ${title}${brandPart}.${hintPart} Finely finished for lightweight comfort and lasting shine, it complements festive attire, wedding ensembles, and everyday ethnic or fusion wear.`,
      concise: (title, brandPart, hintPart) =>
        `${title}${brandPart} — elegant, lightweight, and finely finished.${hintPart} Ideal for festive occasions, gifting, and everyday ethnic styling.`,
      boutique: (title, brandPart, hintPart) =>
        `Discover handcrafted charm with ${title}${brandPart}.${hintPart} Curated for delicate detail, radiant finish, and effortless elegance across celebrations and daily wear.`,
    },
    highlights: [
      'Fine, skin-friendly finish with smooth edges for comfortable wear',
      'Lightweight design suitable for extended festive and everyday use',
      'Elegant styling that pairs effortlessly with sarees, kurtis, and western outfits',
      'Carefully inspected and securely packed before dispatch',
    ],
    care: 'Keep away from perfumes, water, and harsh chemicals. Wipe with a soft dry cloth after use and store in an airtight pouch or box.',
    inBox: (title) => `1 Set / Piece of ${title} (packed securely)`,
  },
  apparel: {
    openings: {
      premium: (title, brandPart, hintPart) =>
        `Refresh your wardrobe with ${title}${brandPart}.${hintPart} Designed for breathable comfort, flattering drape, and dependable stitch quality — an effortless choice for daily wear, work, and festive gatherings.`,
      concise: (title, brandPart, hintPart) =>
        `${title}${brandPart} — comfortable, stylish, and neatly tailored.${hintPart} Soft feel and versatile look suitable for everyday and occasion wear.`,
      boutique: (title, brandPart, hintPart) =>
        `Bring home graceful local style with ${title}${brandPart}.${hintPart} Chosen for its pleasant texture, refined finish, and easy pairing across seasons and celebrations.`,
    },
    highlights: [
      'Comfortable, breathable feel ideal for all-day Indian weather wear',
      'Neat stitching and well-finished edges for lasting shape and durability',
      'Versatile style suited for daily wear, office, outings, and festive occasions',
      'Quality-checked at our local store prior to packing',
    ],
    care: 'Gentle hand wash or mild machine wash separately in cold water. Dry in shade and iron on low-to-medium heat.',
    inBox: (title) => `1 × ${title}`,
  },
  food: {
    openings: {
      premium: (title, brandPart, hintPart) =>
        `Enjoy authentic flavour and everyday freshness with ${title}${brandPart}.${hintPart} Hygienically packed to preserve natural aroma, crispness, and rich taste — ready to serve for family meals, tea-time, or gifting.`,
      concise: (title, brandPart, hintPart) =>
        `${title}${brandPart} — fresh, flavourful, and hygienically packed.${hintPart} Prepared and sealed carefully to lock in taste and quality.`,
      boutique: (title, brandPart, hintPart) =>
        `Savour wholesome local taste with ${title}${brandPart}.${hintPart} Carefully sourced and cleanly packed for honest flavour, freshness, and kitchen convenience.`,
    },
    highlights: [
      'Hygienically packed to preserve natural freshness, aroma, and taste',
      'Carefully selected quality ingredients for rich, authentic flavour',
      'Freshly stocked batch checked before local dispatch',
      'Convenient pack ideal for home pantry, snacking, or sharing with family',
    ],
    care: 'Store in a cool, dry place away from direct sunlight. Reseal tightly or transfer to an airtight container after opening.',
    inBox: (title) => `1 Sealed Pack of ${title}`,
  },
  beauty: {
    openings: {
      premium: (title, brandPart, hintPart) =>
        `Nourish your daily self-care routine with ${title}${brandPart}.${hintPart} Thoughtfully formulated for gentle, refreshing care that leaves you feeling clean, soft, and confident every day.`,
      concise: (title, brandPart, hintPart) =>
        `${title}${brandPart} — gentle everyday care with a pleasant, refreshing finish.${hintPart} Suitable for regular personal care routines.`,
      boutique: (title, brandPart, hintPart) =>
        `Indulge in mindful daily care with ${title}${brandPart}.${hintPart} Crafted to deliver a soothing, clean experience with honest quality you can trust.`,
    },
    highlights: [
      'Gentle formulation suitable for regular everyday care',
      'Pleasant texture and refreshing feel without heaviness',
      'Hygienically sealed pack inspected before dispatch',
      'Easy to include in morning or evening personal care routines',
    ],
    care: 'For external use only. Store in a cool, dry place away from direct heat. Perform a small patch test before first use if you have sensitive skin.',
    inBox: (title) => `1 × ${title}`,
  },
  electronics: {
    openings: {
      premium: (title, brandPart, hintPart) =>
        `Upgrade your everyday tech experience with ${title}${brandPart}.${hintPart} Engineered for dependable performance, user-friendly operation, and compact durability — ideal for home, office, and travel use.`,
      concise: (title, brandPart, hintPart) =>
        `${title}${brandPart} — reliable performance in a sleek, practical build.${hintPart} Ready for smooth everyday use at home or on the go.`,
      boutique: (title, brandPart, hintPart) =>
        `Experience smart, hassle-free utility with ${title}${brandPart}.${hintPart} Carefully tested at our local store for smooth performance and everyday convenience.`,
    },
    highlights: [
      'Consistent, dependable performance built for regular daily usage',
      'Compact, ergonomic design that is easy to handle and carry',
      'Clean finish with durable housing for long-lasting reliability',
      'Checked and securely cushioned prior to local delivery',
    ],
    care: 'Keep away from moisture, extreme heat, and heavy impacts. Clean gently with a dry microfiber cloth.',
    inBox: (title) => `1 × ${title} (with standard included accessories, if applicable)`,
  },
  home: {
    openings: {
      premium: (title, brandPart, hintPart) =>
        `Bring smart functionality and refined charm into your home with ${title}${brandPart}.${hintPart} Designed for everyday utility, sturdy build quality, and clean visual appeal across living spaces and kitchens.`,
      concise: (title, brandPart, hintPart) =>
        `${title}${brandPart} — sturdy, practical, and neatly finished for everyday home use.${hintPart} Easy to clean and built to last.`,
      boutique: (title, brandPart, hintPart) =>
        `Elevate your everyday spaces with ${title}${brandPart}.${hintPart} Thoughtfully crafted for lasting utility, warm aesthetics, and effortless daily convenience.`,
    },
    highlights: [
      'Sturdy construction crafted for dependable daily household use',
      'Clean, attractive finish that blends smoothly with modern and traditional interiors',
      'Easy to maintain, store, and clean after regular use',
      'Carefully inspected and safely packed for local delivery',
    ],
    care: 'Clean gently with mild soap and a soft cloth or sponge. Dry thoroughly before storing.',
    inBox: (title) => `1 × ${title}`,
  },
  stationery: {
    openings: {
      premium: (title, brandPart, hintPart) =>
        `Stay organized and inspired with ${title}${brandPart}.${hintPart} Designed for smooth everyday usability, neat presentation, and reliable quality for students, professionals, and creative work.`,
      concise: (title, brandPart, hintPart) =>
        `${title}${brandPart} — neat, durable, and ideal for school, office, or creative use.${hintPart}`,
      boutique: (title, brandPart, hintPart) =>
        `Make every note and project a pleasure with ${title}${brandPart}.${hintPart} Selected for crisp finish, practical design, and everyday reliability.`,
    },
    highlights: [
      'Clean, reliable quality suited for school, college, and office tasks',
      'Comfortable, practical design for smooth everyday usage',
      'Great choice for personal use or thoughtful gifting',
      'Packed carefully to arrive neat and undamaged',
    ],
    care: 'Store in a dry place away from moisture and direct sunlight.',
    inBox: (title) => `1 × ${title}`,
  },
  general: {
    openings: {
      premium: (title, brandPart, hintPart) =>
        `Discover dependable everyday quality with ${title}${brandPart}.${hintPart} Carefully selected and quality-checked at our local store to deliver lasting value, clean finish, and practical everyday convenience.`,
      concise: (title, brandPart, hintPart) =>
        `${title}${brandPart} — reliable quality, clean finish, and great everyday value.${hintPart} Quality-checked locally before fast doorstep delivery.`,
      boutique: (title, brandPart, hintPart) =>
        `Bring home trusted local quality with ${title}${brandPart}.${hintPart} Curated with care for practical performance, neat design, and great value.`,
    },
    highlights: [
      'Reliable build quality crafted for smooth everyday use',
      'Clean, attractive finish checked thoroughly before packing',
      'Great value for daily needs or thoughtful gifting',
      'Fast local fulfilment directly from our neighbourhood store',
    ],
    care: 'Handle with care and store in a clean, dry place when not in use.',
    inBox: (title) => `1 × ${title}`,
  },
};

export function generateBeautifulProductDescription(input: ProductDescriptionInput): string {
  const tone: DescriptionTone = input.tone ?? 'premium';
  const rawName = input.name.trim() || input.productType?.trim() || input.existingNote?.trim() || 'this product';
  const userHint = extractUserKeywords(input.existingNote, rawName);

  // If seller typed something more specific in description like "women boots" while title is "boots", blend cleanly!
  const effectiveTitle =
    userHint && userHint.toLowerCase().includes(rawName.toLowerCase()) && userHint.length <= 60
      ? toTitleCase(userHint)
      : toTitleCase(rawName);

  const brandClean = input.brand?.trim();
  const brandPart = brandClean ? ` by ${brandClean}` : '';

  const hintPart =
    userHint && effectiveTitle.toLowerCase() !== userHint.toLowerCase()
      ? ` Featuring ${userHint}.`
      : '';

  const domain = detectDomain(input);
  const template = DOMAIN_CONTENT[domain];

  const opening = template.openings[tone](effectiveTitle, brandPart, hintPart);

  const categoryLine = [input.categoryName, input.subcategoryName].filter(Boolean).join(' › ');
  const variantLines = formatVariantSummaryLines(input.variationAttributes);

  const extraSpecs: string[] = [];
  if (categoryLine) extraSpecs.push(`• Category: ${categoryLine}`);
  if (input.productType?.trim() && input.productType.trim().toLowerCase() !== effectiveTitle.toLowerCase()) {
    extraSpecs.push(`• Type: ${toTitleCase(input.productType)}`);
  }
  if (input.shippingWeightGrams?.trim() && Number(input.shippingWeightGrams) > 0) {
    const g = Number(input.shippingWeightGrams);
    extraSpecs.push(`• Approx. Weight: ${g >= 1000 ? `${(g / 1000).toFixed(2).replace(/\.00$/, '')} kg` : `${g} g`}`);
  }
  if (domain === 'food' && input.fssaiNumber?.replace(/\D/g, '').length === 14) {
    extraSpecs.push(`• FSSAI Licensed: ${input.fssaiNumber.replace(/\D/g, '')}`);
  }
  if (domain === 'food' && input.bestBeforeDate?.trim()) {
    extraSpecs.push(`• Best Before: ${input.bestBeforeDate.trim()}`);
  }

  if (tone === 'concise') {
    const bullets = template.highlights.slice(0, 3).map((h) => `• ${h}`);
    const sections = [
      opening,
      ['Key Highlights:', ...bullets].join('\n'),
      ...(variantLines.length ? [['Available Options:', ...variantLines].join('\n')] : []),
      `Package Includes: ${template.inBox(effectiveTitle)}`,
    ];
    return sections.join('\n\n');
  }

  const sections: string[] = [
    opening,
    ['Key Highlights:', ...template.highlights.map((h) => `• ${h}`)].join('\n'),
  ];

  if (variantLines.length || extraSpecs.length) {
    sections.push(['Product Specifications:', ...extraSpecs, ...variantLines].join('\n'));
  }

  sections.push(
    [
      `What's in the Box: ${template.inBox(effectiveTitle)}`,
      `Care & Storage: ${template.care}`,
    ].join('\n'),
  );

  if (tone === 'boutique' && input.shopName?.trim()) {
    sections.push(`Fulfilled fresh from ${input.shopName.trim()} on Quicky — inspected with care for fast local delivery.`);
  }

  return sections.join('\n\n');
}
