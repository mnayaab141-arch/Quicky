export interface LocalServiceItem {
  sno: number;
  slug: string;
  category: string;
  categorySlug: string;
  name: string;
  subServices: string;
  serviceMode: string;
}

export const LOCAL_SERVICES_CATALOG: readonly LocalServiceItem[] = [
  // 1. Home Repairs & Maintenance (7)
  {
    sno: 1,
    slug: 'electrician',
    category: 'Home Repairs & Maintenance',
    categorySlug: 'home-repairs-maintenance',
    name: 'Electrician',
    subServices: 'Wiring, fan/inverter/geyser installation, switchboard repair',
    serviceMode: 'Home Visit',
  },
  {
    sno: 2,
    slug: 'plumber',
    category: 'Home Repairs & Maintenance',
    categorySlug: 'home-repairs-maintenance',
    name: 'Plumber',
    subServices: 'Pipe leak repair, tap/bathroom fittings, motor & tank setup',
    serviceMode: 'Home Visit',
  },
  {
    sno: 3,
    slug: 'carpenter',
    category: 'Home Repairs & Maintenance',
    categorySlug: 'home-repairs-maintenance',
    name: 'Carpenter',
    subServices: 'Furniture repair/assembly, door locks, modular kitchen fixes',
    serviceMode: 'Home Visit',
  },
  {
    sno: 4,
    slug: 'painter',
    category: 'Home Repairs & Maintenance',
    categorySlug: 'home-repairs-maintenance',
    name: 'Painter',
    subServices: 'Interior & exterior wall painting, waterproofing, putty work',
    serviceMode: 'Home Visit',
  },
  {
    sno: 5,
    slug: 'ac-appliance-repair',
    category: 'Home Repairs & Maintenance',
    categorySlug: 'home-repairs-maintenance',
    name: 'AC & Appliance Repair',
    subServices: 'AC servicing, refrigerator, washing machine, microwave & TV repair',
    serviceMode: 'Home Visit',
  },
  {
    sno: 6,
    slug: 'ro-water-purifier-repair',
    category: 'Home Repairs & Maintenance',
    categorySlug: 'home-repairs-maintenance',
    name: 'RO Water Purifier Repair',
    subServices: 'Filter replacement, membrane service, new RO installation',
    serviceMode: 'Home Visit',
  },
  {
    sno: 7,
    slug: 'home-deep-cleaning',
    category: 'Home Repairs & Maintenance',
    categorySlug: 'home-repairs-maintenance',
    name: 'Home Deep Cleaning',
    subServices: 'Full house cleaning, sofa/mattress shampooing, bathroom sanitization',
    serviceMode: 'Home Visit',
  },

  // 2. Personal Care & Fashion (6)
  {
    sno: 8,
    slug: 'beauty-parlour-women',
    category: 'Personal Care & Fashion',
    categorySlug: 'personal-care-fashion',
    name: 'Beauty Parlour (Women)',
    subServices: 'Facial, waxing, threading, haircut, manicure & pedicure',
    serviceMode: 'Salon / Home Visit',
  },
  {
    sno: 9,
    slug: 'mens-salon-grooming',
    category: 'Personal Care & Fashion',
    categorySlug: 'personal-care-fashion',
    name: "Men's Salon & Grooming",
    subServices: 'Haircut, beard styling, head massage, facial grooming',
    serviceMode: 'Salon / Home Visit',
  },
  {
    sno: 10,
    slug: 'bridal-party-makeup-artist',
    category: 'Personal Care & Fashion',
    categorySlug: 'personal-care-fashion',
    name: 'Bridal & Party Makeup Artist',
    subServices: 'Bridal makeup, engagement/party look, saree draping',
    serviceMode: 'Salon / Venue',
  },
  {
    sno: 11,
    slug: 'mehndi-artist',
    category: 'Personal Care & Fashion',
    categorySlug: 'personal-care-fashion',
    name: 'Mehndi Artist',
    subServices: 'Bridal mehndi, festive & party henna designs',
    serviceMode: 'Home / Venue',
  },
  {
    sno: 12,
    slug: 'tailor-boutique',
    category: 'Personal Care & Fashion',
    categorySlug: 'personal-care-fashion',
    name: 'Tailor & Boutique',
    subServices: 'Blouse/suit stitching, custom ethnic wear, alterations, embroidery',
    serviceMode: 'Shop / Pickup',
  },
  {
    sno: 13,
    slug: 'laundry-dry-cleaning',
    category: 'Personal Care & Fashion',
    categorySlug: 'personal-care-fashion',
    name: 'Laundry & Dry Cleaning',
    subServices: 'Wash & fold, steam ironing, saree polishing, shoe cleaning',
    serviceMode: 'Pickup & Delivery',
  },

  // 3. Education & Coaching (3)
  {
    sno: 14,
    slug: 'coaching-classes',
    category: 'Education & Coaching',
    categorySlug: 'education-coaching',
    name: 'Coaching Classes',
    subServices: 'Batch tuition for board exams and competitive entrance tests',
    serviceMode: 'Institute / Online',
  },
  {
    sno: 15,
    slug: 'spoken-english-trainer',
    category: 'Education & Coaching',
    categorySlug: 'education-coaching',
    name: 'Spoken English Trainer',
    subServices: 'Communication skills, grammar, interview preparation',
    serviceMode: 'Institute / Online',
  },
  {
    sno: 16,
    slug: 'music-dance-art-teacher',
    category: 'Education & Coaching',
    categorySlug: 'education-coaching',
    name: 'Music, Dance & Art Teacher',
    subServices: 'Singing, musical instruments, dance, drawing & painting classes',
    serviceMode: 'Home / Institute',
  },

  // 4. Healthcare & Wellness (2)
  {
    sno: 17,
    slug: 'doctor-general-physician',
    category: 'Healthcare & Wellness',
    categorySlug: 'healthcare-wellness',
    name: 'Doctor (General Physician)',
    subServices: 'Routine checkups, fever/infection consultation, primary care',
    serviceMode: 'Clinic / Home Visit',
  },
  {
    sno: 18,
    slug: 'pathology-lab-sample-collection',
    category: 'Healthcare & Wellness',
    categorySlug: 'healthcare-wellness',
    name: 'Pathology Lab & Sample Collection',
    subServices: 'Blood/urine tests, full-body checkups, home sample collection & reports',
    serviceMode: 'Lab / Home Visit',
  },

  // 5. Food & Events (5)
  {
    sno: 19,
    slug: 'daily-tiffin-dabba-service',
    category: 'Food & Events',
    categorySlug: 'food-events',
    name: 'Daily Tiffin / Dabba Service',
    subServices: 'Home-style lunch and dinner tiffin subscription',
    serviceMode: 'Doorstep Delivery',
  },
  {
    sno: 20,
    slug: 'home-baker-custom-cakes',
    category: 'Food & Events',
    categorySlug: 'food-events',
    name: 'Home Baker & Custom Cakes',
    subServices: 'Birthday/anniversary custom cakes, cupcakes, festive hampers',
    serviceMode: 'Pickup / Delivery',
  },
  {
    sno: 21,
    slug: 'event-balloon-decoration',
    category: 'Food & Events',
    categorySlug: 'food-events',
    name: 'Event & Balloon Decoration',
    subServices: 'Birthday, anniversary, baby shower & haldi/mehndi decor',
    serviceMode: 'Home / Venue',
  },
  {
    sno: 22,
    slug: 'tent-house-sound-system',
    category: 'Food & Events',
    categorySlug: 'food-events',
    name: 'Tent House & Sound System',
    subServices: 'Mandap, chairs, lighting, stage, and DJ/sound setup',
    serviceMode: 'Event Venue',
  },
  {
    sno: 23,
    slug: 'photographer-videographer',
    category: 'Food & Events',
    categorySlug: 'food-events',
    name: 'Photographer & Videographer',
    subServices: 'Wedding shoots, pre-wedding, birthday & product photography',
    serviceMode: 'On Location',
  },

  // 6. Household & Mobility (2)
  {
    sno: 24,
    slug: 'driver-on-demand',
    category: 'Household & Mobility',
    categorySlug: 'household-mobility',
    name: 'Driver on Demand',
    subServices: 'Hourly, daily, or outstation personal car driver',
    serviceMode: 'Doorstep',
  },
  {
    sno: 25,
    slug: 'bike-car-mechanic-wash',
    category: 'Household & Mobility',
    categorySlug: 'household-mobility',
    name: 'Bike & Car Mechanic / Wash',
    subServices: 'Doorstep vehicle servicing, puncture/battery help, foam wash',
    serviceMode: 'Garage / Doorstep',
  },

  // 7. Tech & Professional Services (6)
  {
    sno: 26,
    slug: 'computer-laptop-mobile-repair',
    category: 'Tech & Professional Services',
    categorySlug: 'tech-professional-services',
    name: 'Computer, Laptop & Mobile Repair',
    subServices: 'Screen/battery replacement, OS install, hardware repair',
    serviceMode: 'Shop / Home Visit',
  },
  {
    sno: 27,
    slug: 'cctv-wifi-installation',
    category: 'Tech & Professional Services',
    categorySlug: 'tech-professional-services',
    name: 'CCTV & Wi-Fi Installation',
    subServices: 'Security camera setup, router configuration, networking',
    serviceMode: 'Home / Office',
  },
  {
    sno: 28,
    slug: 'csc-online-form-document-agent',
    category: 'Tech & Professional Services',
    categorySlug: 'tech-professional-services',
    name: 'CSC / Online Form & Document Agent',
    subServices: 'PAN, Aadhaar updates, certificates, exam forms, bill payments',
    serviceMode: 'Center / Online',
  },
  {
    sno: 29,
    slug: 'graphic-designer',
    category: 'Tech & Professional Services',
    categorySlug: 'tech-professional-services',
    name: 'Graphic Designer',
    subServices: 'Logo design, social media posters, banners, visiting cards, wedding cards & flex design',
    serviceMode: 'Online / Studio',
  },
  {
    sno: 30,
    slug: 'data-entry-typing-operator',
    category: 'Tech & Professional Services',
    categorySlug: 'tech-professional-services',
    name: 'Data Entry & Typing Operator',
    subServices: 'Excel data entry, Hindi/English typing, PDF conversion, form filling & digitization',
    serviceMode: 'Online / Office',
  },
  {
    sno: 31,
    slug: 'printing-publication',
    category: 'Tech & Professional Services',
    categorySlug: 'tech-professional-services',
    name: 'Printing & Publication',
    subServices: 'Flex/banner printing, wedding & visiting cards, pamphlets, bill books, book publishing & binding',
    serviceMode: 'Shop / Delivery',
  },
];

export const LOCAL_SERVICE_CATEGORIES: readonly { slug: string; name: string; count: number }[] = [
  { slug: 'home-repairs-maintenance', name: 'Home Repairs & Maintenance', count: 7 },
  { slug: 'personal-care-fashion', name: 'Personal Care & Fashion', count: 6 },
  { slug: 'education-coaching', name: 'Education & Coaching', count: 3 },
  { slug: 'healthcare-wellness', name: 'Healthcare & Wellness', count: 2 },
  { slug: 'food-events', name: 'Food & Events', count: 5 },
  { slug: 'household-mobility', name: 'Household & Mobility', count: 2 },
  { slug: 'tech-professional-services', name: 'Tech & Professional Services', count: 6 },
];

export function findLocalServiceBySlug(slug: string): LocalServiceItem | undefined {
  return LOCAL_SERVICES_CATALOG.find((item) => item.slug === slug);
}
