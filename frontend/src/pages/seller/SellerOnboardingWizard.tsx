import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gift,
  Home,
  Landmark,
  Loader2,
  LocateFixed,
  Mail,
  Shirt,
  Utensils,
} from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../AuthContext';
import { QuickyLogo } from '../../modules/quicky/QuickyLogo';
import { QuickyThemeToggle } from '../../modules/quicky/QuickyPrimitives';
import { displayQuickyError, normalizePhoneE164 } from '../../modules/quicky/quickyFormat';

export interface CategoryOption {
  id: string;
  name: string;
  desc: string;
  icon: LucideIcon;
  isFood: boolean;
  backendCategory: 'FOOD' | 'TEXTILES' | 'HANDICRAFT' | 'HERBAL';
}

export const CATEGORIES: CategoryOption[] = [
  {
    id: 'grocery-daily-essentials',
    name: 'Grocery & Daily Essentials',
    desc: 'Rice, grains, pulses, staples, dairy, fruits & vegetables',
    icon: Utensils,
    isFood: true,
    backendCategory: 'FOOD',
  },
  {
    id: 'packaged-food-beverages',
    name: 'Packaged Food & Beverages',
    desc: 'Packaged snacks, sweets, tea, coffee & beverages',
    icon: Utensils,
    isFood: true,
    backendCategory: 'FOOD',
  },
  {
    id: 'clothing-fashion',
    name: 'Clothing & Fashion',
    desc: 'Men, women and kids clothing, ethnic & western wear',
    icon: Shirt,
    isFood: false,
    backendCategory: 'TEXTILES',
  },
  {
    id: 'footwear',
    name: 'Footwear',
    desc: 'Sports shoes, sandals, slippers & formal footwear',
    icon: Shirt,
    isFood: false,
    backendCategory: 'TEXTILES',
  },
  {
    id: 'jewellery',
    name: 'Jewellery',
    desc: 'Earrings, necklaces, rings, bangles & jewellery sets',
    icon: Gift,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'watches',
    name: 'Watches',
    desc: 'Men, women and smartwatches',
    icon: Gift,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'bags-luggage',
    name: 'Bags & Luggage',
    desc: 'Handbags, backpacks, travel bags & suitcases',
    icon: Gift,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'beauty-personal-care',
    name: 'Beauty & Personal Care',
    desc: 'Skincare, haircare, makeup & fragrances',
    icon: Gift,
    isFood: false,
    backendCategory: 'HERBAL',
  },
  {
    id: 'health-wellness',
    name: 'Health & Wellness',
    desc: 'Personal wellness & fitness accessories',
    icon: Gift,
    isFood: false,
    backendCategory: 'HERBAL',
  },
  {
    id: 'electronics',
    name: 'Electronics',
    desc: 'Televisions, cameras, audio devices & accessories',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'mobiles-accessories',
    name: 'Mobiles & Accessories',
    desc: 'Smartphones, covers, chargers & power banks',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'computers-accessories',
    name: 'Computers & Accessories',
    desc: 'Laptops, peripherals, printers & storage',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'home-appliances',
    name: 'Home Appliances',
    desc: 'Kitchen appliances and household electrical products',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'home-kitchen',
    name: 'Home & Kitchen',
    desc: 'Cookware, dining, storage & kitchen essentials',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'furniture-home-decor',
    name: 'Furniture & Home Decor',
    desc: 'Furniture, curtains, lamps & decorative items',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'home-improvement-hardware',
    name: 'Home Improvement & Hardware',
    desc: 'Tools, electrical, plumbing & building accessories',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'books-stationery',
    name: 'Books & Stationery',
    desc: 'School books, novels, notebooks & office supplies',
    icon: Gift,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'toys-games',
    name: 'Toys & Games',
    desc: 'Educational toys, puzzles, dolls & board games',
    icon: Gift,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'baby-products',
    name: 'Baby Products',
    desc: 'Baby clothing, feeding, care & nursery products',
    icon: Gift,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'sports-fitness',
    name: 'Sports & Fitness',
    desc: 'Sports equipment, gym gear & yoga products',
    icon: Shirt,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'automotive-bike-accessories',
    name: 'Automotive & Bike Accessories',
    desc: 'Vehicle care, helmets & accessories',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'garden-outdoor',
    name: 'Garden & Outdoor',
    desc: 'Gardening tools, plants, pots & outdoor accessories',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'pet-supplies',
    name: 'Pet Supplies',
    desc: 'Pet food, toys, grooming & accessories',
    icon: Gift,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'musical-instruments',
    name: 'Musical Instruments',
    desc: 'Guitars, keyboards, drums & musical accessories',
    icon: Gift,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'gifts-handicrafts',
    name: 'Gifts & Handicrafts',
    desc: 'Handmade products, decorative crafts & local handicrafts',
    icon: Gift,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
  {
    id: 'office-business-supplies',
    name: 'Office & Business Supplies',
    desc: 'Office equipment, furniture & business supplies',
    icon: Home,
    isFood: false,
    backendCategory: 'HANDICRAFT',
  },
];

const DAYS_OF_WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_FULL_MAP: Record<string, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

const STEPS = [
  { number: 1, title: 'Contact' },
  { number: 2, title: 'Category & Tax' },
  { number: 3, title: 'Pickup Address' },
  { number: 4, title: 'Bank Details' },
  { number: 5, title: 'Store Profile' },
];

const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi',
  'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];

function lookupPincode(pin: string): { city: string; state: string } | null {
  if (pin.startsWith('470')) return { city: 'Damoh', state: 'Madhya Pradesh' };
  if (pin.startsWith('482')) return { city: 'Jabalpur', state: 'Madhya Pradesh' };
  if (pin.startsWith('462')) return { city: 'Bhopal', state: 'Madhya Pradesh' };
  if (pin.startsWith('452')) return { city: 'Indore', state: 'Madhya Pradesh' };
  if (pin.startsWith('560') || pin.startsWith('56')) return { city: 'Bengaluru', state: 'Karnataka' };
  if (pin.startsWith('400') || pin.startsWith('401')) return { city: 'Mumbai', state: 'Maharashtra' };
  if (pin.startsWith('110') || pin.startsWith('11')) return { city: 'New Delhi', state: 'Delhi' };
  if (pin.startsWith('500')) return { city: 'Hyderabad', state: 'Telangana' };
  if (pin.startsWith('600')) return { city: 'Chennai', state: 'Tamil Nadu' };
  if (pin.startsWith('700')) return { city: 'Kolkata', state: 'West Bengal' };
  if (pin.startsWith('380')) return { city: 'Ahmedabad', state: 'Gujarat' };
  if (pin.startsWith('411')) return { city: 'Pune', state: 'Maharashtra' };
  if (pin.startsWith('302')) return { city: 'Jaipur', state: 'Rajasthan' };
  if (pin.startsWith('226')) return { city: 'Lucknow', state: 'Uttar Pradesh' };
  return null;
}

export interface SellerOnboardingWizardProps {
  cityAdminMode?: boolean;
  assignedCity?: string;
  onCityAdminComplete?: (sellerName: string) => void;
  onCancel?: () => void;
}

export function SellerOnboardingWizard({
  cityAdminMode = false,
  assignedCity,
  onCityAdminComplete,
  onCancel,
}: SellerOnboardingWizardProps = {}): ReactNode {
  const navigate = useNavigate();
  const { user, reloadUser, setSession } = useAuth();

  // Sync with global Quicky Light/Dark theme (seller.pdf pp. 3–4)
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => {
    const saved = document.documentElement.dataset.theme || localStorage.getItem('quicky-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const handleThemeChange = (next: 'light' | 'dark') => {
    setThemeState(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem('quicky-theme', next);
    localStorage.setItem('esakhi-theme', next);
  };

  const [currentStep, setCurrentStep] = useState(1);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [submittedPendingApproval, setSubmittedPendingApproval] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Step 1: Contact Details (do not prefill from City Admin's own profile in cityAdminMode)
  const [mobile, setMobile] = useState(() => {
    if (cityAdminMode) return '';
    const raw = (user?.phoneE164 || user?.phone || '').replace(/\D/g, '');
    return raw.length >= 10 ? raw.slice(-10) : '';
  });
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [mobileVerified, setMobileVerified] = useState(() => cityAdminMode || Boolean(user?.phoneE164 || user?.phone));
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [email, setEmail] = useState(cityAdminMode ? '' : (user?.email || ''));

  // Step 2: Category, Tax & FSSAI
  const [selectedCategory, setSelectedCategory] = useState(CATEGORIES[0].id);
  const [taxType, setTaxType] = useState<'GSTIN' | 'UIN'>('GSTIN');
  const [taxNumber, setTaxNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [taxVerified, setTaxVerified] = useState(false);
  const [verifyingTax, setVerifyingTax] = useState(false);
  const [taxEntityName, setTaxEntityName] = useState('');
  const [fssai, setFssai] = useState('');

  // Step 3: Pickup Address
  const [addressType, setAddressType] = useState<'shop' | 'warehouse' | 'home'>('shop');
  const [pincode, setPincode] = useState('470661');
  const [pincodeVerified, setPincodeVerified] = useState(true);
  const [city, setCity] = useState(assignedCity || 'Damoh');
  const [stateName, setStateName] = useState('Madhya Pradesh');
  const [building, setBuilding] = useState('');
  const [street, setStreet] = useState('');
  const [landmark, setLandmark] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsStatus, setGpsStatus] = useState('');

  // Step 4: Bank Details
  const [accountHolderName, setAccountHolderName] = useState(cityAdminMode ? '' : (user?.name || ''));
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [bankVerified, setBankVerified] = useState(false);
  const [verifyingBank, setVerifyingBank] = useState(false);
  const [verifiedBranch, setVerifiedBranch] = useState('');

  // Step 5: Store Profile & Operating Hours
  const [storeName, setStoreName] = useState('');
  const [ownerName, setOwnerName] = useState(cityAdminMode ? '' : (user?.name || ''));
  const [storeDescription, setStoreDescription] = useState('');
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [openTime, setOpenTime] = useState('09:30');
  const [closeTime, setCloseTime] = useState('20:30');
  const [openDays, setOpenDays] = useState<string[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const [declarationAccepted, setDeclarationAccepted] = useState(false);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cityAdminMode) return;
    if (user) {
      const digits = (user.phoneE164 || user.phone || '').replace(/\D/g, '');
      if (digits.length >= 10 && !mobile) {
        setMobile(digits.slice(-10));
        setMobileVerified(true);
      }
      if (user.email && !email) setEmail(user.email);
      if (user.name && !ownerName) setOwnerName(user.name);
      if (user.name && !accountHolderName) setAccountHolderName(user.name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, cityAdminMode]);

  const activeCategoryObj = CATEGORIES.find((c) => c.id === selectedCategory) || CATEGORIES[0];
  const isFoodCategory = activeCategoryObj.isFood;

  const clearError = (field: string) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  // --- REAL BACKEND VERIFICATION HANDLERS ---

  const handleSendOtp = async () => {
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setErrors((prev) => ({ ...prev, mobile: 'Enter a valid 10-digit Indian mobile number.' }));
      return;
    }
    clearError('mobile');
    setSendingOtp(true);
    try {
      await api.sendOtp(normalizePhoneE164(mobile));
      setOtpSent(true);
    } catch (err) {
      setErrors((prev) => ({ ...prev, mobile: displayQuickyError(err) }));
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!/^\d{6}$/.test(otp.trim())) {
      setErrors((prev) => ({ ...prev, otp: 'Enter the 6-digit OTP sent to your mobile.' }));
      return;
    }
    clearError('otp');
    clearError('mobile');
    setVerifyingOtp(true);
    try {
      const session = await api.verifyOtp(normalizePhoneE164(mobile), otp.trim());
      const token = session.token || session.accessToken;
      if (session.user && token) {
        setSession(session.user, token);
      }
      setMobileVerified(true);
      setOtpSent(false);
    } catch (err) {
      setErrors((prev) => ({ ...prev, otp: displayQuickyError(err) }));
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleVerifyTax = async () => {
    const cleaned = taxNumber.trim().toUpperCase();
    if (!cleaned) {
      setErrors((prev) => ({ ...prev, taxNumber: `Enter your ${taxType === 'GSTIN' ? 'GSTIN' : 'Enrolment ID / UIN'}.` }));
      return;
    }
    if (!cityAdminMode) {
      if (taxType === 'GSTIN') {
        if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(cleaned)) {
          setErrors((prev) => ({ ...prev, taxNumber: 'Enter a valid 15-character GSTIN (e.g., 23AABCU9603R1ZM).' }));
          return;
        }
      } else if (cleaned.length < 10 || cleaned.length > 20) {
        setErrors((prev) => ({
          ...prev,
          taxNumber: 'Enter a valid GST Enrolment ID (e.g., 232600158670ESD).',
        }));
        return;
      }
    }

    clearError('taxNumber');
    setVerifyingTax(true);
    try {
      if (taxType === 'GSTIN') {
        const extractedPan = cleaned.length >= 12 && /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleaned.slice(2, 12)) ? cleaned.slice(2, 12) : '';
        if (!panNumber && extractedPan) setPanNumber(extractedPan);
        const res = await api.verifyGstin({ gstin: cleaned, ...(panNumber || extractedPan ? { panNumber: panNumber || extractedPan } : {}) });
        setTaxVerified(Boolean(res.isValid));
        setTaxEntityName(res.legalNameOfBusiness ? `${res.legalNameOfBusiness} • Verified` : 'Active Regular Taxpayer • Verified');
      } else {
        const res = await api.verifyEnrolmentId({ enrolmentId: cleaned, ...(panNumber ? { panNumber } : {}) });
        setTaxVerified(Boolean(res.isValid));
        if (res.pan && !panNumber) setPanNumber(res.pan);
        if (res.tradeName && !storeName) setStoreName(res.tradeName);
        else if (res.legalNameOfBusiness && !storeName) setStoreName(res.legalNameOfBusiness);
        if (res.cardholderName && !ownerName) setOwnerName(res.cardholderName);
        if (res.legalNameOfBusiness) {
          setTaxEntityName(`${res.legalNameOfBusiness} (${res.stateName}) • Verified`);
        } else if (res.source === 'CITY_ADMIN_ALLOWED' || cityAdminMode) {
          setTaxEntityName(`City Admin Enrolment ID (${cleaned}) • Automatically Verified`);
        } else {
          setTaxEntityName(`GST Portal Enrolment ID (${res.stateName} · Code ${res.stateCode}) • Verified`);
        }
      }
    } catch (err) {
      if (cityAdminMode) {
        // City Admin entries are always accepted and saved directly on submit
        setTaxVerified(true);
        setTaxEntityName(`City Admin ${taxType === 'GSTIN' ? 'GSTIN' : 'Enrolment ID'} (${cleaned}) • Accepted`);
      } else {
        setErrors((prev) => ({ ...prev, taxNumber: displayQuickyError(err) }));
      }
    } finally {
      setVerifyingTax(false);
    }
  };

  const handlePincodeChange = (val: string) => {
    const clean = val.replace(/\D/g, '').slice(0, 6);
    setPincode(clean);
    clearError('pincode');
    if (clean.length === 6) {
      if (clean !== '470661') {
        setPincodeVerified(false);
        setErrors((prev) => ({
          ...prev,
          pincode: 'Quicky is not providing services here.',
        }));
        return;
      }
      const match = lookupPincode(clean);
      if (match) {
        setCity(match.city);
        setStateName(match.state);
        clearError('city');
        clearError('stateName');
      }
      setPincodeVerified(true);
    } else {
      setPincodeVerified(false);
    }
  };

  const handleDetectLocation = () => {
    setGpsStatus('');
    if (!navigator.geolocation) {
      setGpsStatus('Geolocation is unavailable in this browser. Enter your pickup address manually.');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        setCoords({ lat: latitude, lng: longitude });
        try {
          const res = await api.reverseAddress(latitude, longitude);
          if (res?.postalCode && /^\d{6}$/.test(res.postalCode)) {
            setPincode(res.postalCode);
            if (res.postalCode === '470661') {
              setPincodeVerified(true);
              clearError('pincode');
            } else {
              setPincodeVerified(false);
              setErrors((prev) => ({
                ...prev,
                pincode: 'Quicky currently serves PIN code 470661 only. Only shops with PIN code 470661 can register.',
              }));
            }
          }
          if (res?.villageOrCity || res?.district) setCity(res.villageOrCity || res.district || '');
          if (res?.state) setStateName(res.state);
          const addr = [res?.houseNumber, res?.street, res?.area].filter(Boolean).join(', ');
          if (addr && !street.trim()) setStreet(addr);
          setGpsStatus(`Location detected (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`);
        } catch {
          setGpsStatus(`GPS pinned (${latitude.toFixed(4)}, ${longitude.toFixed(4)}). Complete address fields below.`);
        } finally {
          setLocatingGps(false);
        }
      },
      () => {
        setLocatingGps(false);
        setGpsStatus('Location permission denied. Enter your pickup address manually.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleVerifyIfsc = async () => {
    const cleaned = ifsc.trim().toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleaned)) {
      setErrors((prev) => ({ ...prev, ifsc: 'Enter a valid 11-character IFSC code (e.g., SBIN0006675).' }));
      return;
    }
    clearError('ifsc');
    setVerifyingBank(true);
    try {
      const res = await api.verifyIfsc(cleaned);
      setBankVerified(res.valid);
      setBankName(res.bankName);
      setVerifiedBranch(res.displayBranch);
    } catch (err) {
      setErrors((prev) => ({ ...prev, ifsc: displayQuickyError(err) }));
    } finally {
      setVerifyingBank(false);
    }
  };

  const validateStep = (step: number): boolean => {
    const next: Record<string, string> = {};

    if (step === 1) {
      if (!/^[6-9]\d{9}$/.test(mobile)) next.mobile = 'Enter a valid 10-digit Indian mobile number.';
      else if (!cityAdminMode && !mobileVerified) next.mobile = 'Please verify your mobile number with OTP to continue.';
      if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        next.email = 'Enter a valid email address.';
      }
    }

    if (step === 2) {
      if (!taxNumber.trim()) next.taxNumber = `Enter your ${taxType === 'GSTIN' ? 'GSTIN' : 'Enrolment ID / UIN'}.`;
      else if (!cityAdminMode && !taxVerified) next.taxNumber = `Click "Verify" to validate your ${taxType === 'GSTIN' ? 'GSTIN' : 'Enrolment ID'}.`;

      const gstPanCandidate = taxType === 'GSTIN' && taxNumber.trim().length >= 12 ? taxNumber.trim().toUpperCase().slice(2, 12) : '';
      const effectivePan = (panNumber || (/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(gstPanCandidate) ? gstPanCandidate : '')).toUpperCase();
      if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(effectivePan)) {
        next.panNumber = 'Enter a valid 10-character PAN (e.g., ABCDE1234F).';
      }

      const cleanFssai = fssai.replace(/\s+/g, '');
      if (isFoodCategory && !/^\d{14}$/.test(cleanFssai)) {
        next.fssai = '14-digit FSSAI License Number is mandatory for Grocery & Food sellers.';
      } else if (cleanFssai && !/^\d{14}$/.test(cleanFssai)) {
        next.fssai = 'FSSAI License Number must be exactly 14 digits.';
      }
    }

    if (step === 3) {
      if (!/^\d{6}$/.test(pincode)) next.pincode = 'Enter a valid 6-digit PIN code.';
      else if (pincode.trim() !== '470661') next.pincode = 'Quicky is not providing services here.';
      if (!city.trim()) next.city = 'City / District is required.';
      if (!stateName.trim()) next.stateName = 'State is required.';
      if (!building.trim()) next.building = 'Building, flat, shop number, or floor is required.';
      if (!street.trim()) next.street = 'Road, street, area, or colony is required.';
    }

    if (step === 4) {
      if (!accountHolderName.trim()) next.accountHolderName = 'Account holder name is required.';
      if (!/^\d{9,18}$/.test(accountNumber.trim())) next.accountNumber = 'Enter a valid 9–18 digit bank account number.';
      if (accountNumber.trim() !== confirmAccountNumber.trim()) next.confirmAccountNumber = 'Account numbers do not match.';
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc.trim().toUpperCase())) next.ifsc = 'Enter a valid 11-character IFSC code.';
      else if (!bankVerified) next.ifsc = 'Click "Verify" to confirm your IFSC and bank branch.';
    }

    if (step === 5) {
      if (!storeName.trim() || storeName.trim().length < 2) next.storeName = 'Store name is required.';
      if (!ownerName.trim() || ownerName.trim().length < 2) next.ownerName = 'Owner full name is required.';
      if (openDays.length === 0) next.openDays = 'Select at least one open day for pickup.';
      if (!declarationAccepted) next.declaration = 'Please accept the Quicky Supplier Terms & Policies.';
    }

    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleContinueOrSubmit = async () => {
    if (!validateStep(currentStep)) return;
    if (currentStep < 5) {
      setCurrentStep((s) => s + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setIsSubmitting(true);
    clearError('submit');
    try {
      const effectivePan = (panNumber || (taxType === 'GSTIN' ? taxNumber.trim().toUpperCase().slice(2, 12) : '')).toUpperCase();
      const weeklyOffDays = DAYS_OF_WEEK.filter((d) => !openDays.includes(d)).map((d) => DAY_FULL_MAP[d] || d);

      const commonPayload = {
        taxDetails: {
          hasGst: taxType === 'GSTIN',
          ...(taxType === 'GSTIN' ? { gstin: taxNumber.trim().toUpperCase() } : {}),
          hasEnrolmentId: taxType === 'UIN',
          ...(taxType === 'UIN' ? { enrolmentId: taxNumber.trim().toUpperCase() } : {}),
          panNumber: effectivePan,
          businessName: storeName.trim(),
          email: email.trim().toLowerCase(),
        },
        pickupAddress: {
          addressType,
          streetAddress: `${building.trim()}, ${street.trim()}`,
          locality: street.trim(),
          city: city.trim(),
          state: stateName.trim(),
          pincode: pincode.trim(),
          landmark: landmark.trim(),
          ...(coords ? { latitude: coords.lat, longitude: coords.lng } : {}),
        },
        bankDetails: {
          accountHolderName: accountHolderName.trim() || ownerName.trim(),
          bankName: bankName.trim() || 'Verified Bank',
          accountNumber: accountNumber.trim(),
          ifscCode: ifsc.trim().toUpperCase(),
          accountType: 'SAVINGS' as const,
        },
        supplierDetails: {
          shgName: storeName.trim(),
          storeDisplayName: storeName.trim(),
          storeDescription: storeDescription.trim(),
          shgLeaderName: ownerName.trim(),
          numberOfMembers: 1,
          category: activeCategoryObj.backendCategory,
          isFoodSeller: isFoodCategory,
          ...(fssai.trim() ? { fssaiNumber: fssai.trim() } : {}),
          district: city.trim() || 'Damoh',
        },
        operatingHours: {
          openTime,
          closeTime,
          weeklyOffDays,
          isClosedOverride: false,
        },
      };

      if (cityAdminMode) {
        await api.createCityAdminSeller({
          name: ownerName.trim(),
          phone: normalizePhoneE164(mobile),
          email: email.trim().toLowerCase(),
          shgName: storeName.trim(),
          category: activeCategoryObj.backendCategory,
          address: `${building.trim()}, ${street.trim()}`,
          ...commonPayload,
        });
        onCityAdminComplete?.(storeName.trim());
        return;
      }

      const res = await api.onboardSeller({
        phone: normalizePhoneE164(mobile),
        commissionPolicyAccepted: true,
        ...commonPayload,
      });

      const token = res.token || res.accessToken;
      if (res.user && token) {
        setSession(res.user, token);
      }
      await reloadUser().catch(() => {});
      setSubmittedPendingApproval(res.pendingApproval !== false && res.user?.role !== 'seller');
      setIsSubmitted(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setErrors((prev) => ({ ...prev, submit: displayQuickyError(err) }));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAvatarUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => setAvatarPreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const toggleDay = (day: string) => {
    clearError('openDays');
    setOpenDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  };

  const initials = storeName.trim()
    ? storeName.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')
    : 'ST';

  return (
    <div className="qs-shell" style={cityAdminMode ? { minHeight: 'auto', background: 'transparent' } : undefined}>
      {!cityAdminMode ? (
        <header className="qs-topbar">
          <div className="qs-topbar-inner" style={{ maxWidth: 960 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
              <Link to="/" aria-label="Quicky Home" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
                <QuickyLogo theme={theme} height={28} />
              </Link>
              <span className="qs-pill-hub">Seller Hub • 0% Penalty</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              {!isSubmitted && (
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--qs-text-body)' }}>
                  Step <strong style={{ color: 'var(--qs-text)' }}>{currentStep}</strong> of 5
                </span>
              )}
              <QuickyThemeToggle theme={theme} onChange={handleThemeChange} />
            </div>
          </div>
        </header>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.85rem 1.25rem', borderBottom: '1px solid var(--ca-border)', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '0.96rem', color: 'var(--ca-text)' }}>Direct Seller Onboarding · {assignedCity || 'Damoh'}</strong>
            <span className="qs-pill-hub">Step {currentStep} of 5</span>
          </div>
          {onCancel && (
            <button type="button" className="city-admin-secondary-button" onClick={onCancel}>
              ✕ Cancel Onboarding
            </button>
          )}
        </div>
      )}

      <main style={{ flex: 1, width: '100%', maxWidth: 680, margin: '0 auto', padding: cityAdminMode ? '1.25rem 1rem 2rem' : '1.75rem 1rem 3rem' }}>
        {!isSubmitted ? (
          <>
            {/* 5-Step Horizontal Stepper (seller.pdf pp. 3–4) */}
            <nav aria-label="Seller registration steps" className="qs-stepper">
              <div className="qs-stepper-track" aria-hidden="true" />
              <div
                className="qs-stepper-fill"
                style={{ width: `calc(${((currentStep - 1) / (STEPS.length - 1)) * 100}% - 48px)` }}
                aria-hidden="true"
              />
              {STEPS.map((step) => {
                const isDone = currentStep > step.number;
                const isActive = currentStep === step.number;
                return (
                  <button
                    key={step.number}
                    type="button"
                    className={`qs-step-node ${isActive ? 'active' : isDone ? 'done' : ''}`}
                    onClick={() => { if (isDone) setCurrentStep(step.number); }}
                    disabled={!isDone && !isActive}
                  >
                    <span className="qs-step-circle">
                      {isDone ? <Check size={16} strokeWidth={3} /> : step.number}
                    </span>
                    <span className="qs-step-label">{step.title}</span>
                  </button>
                );
              })}
            </nav>

            {/* Centered Wizard Card */}
            <section className="qs-card qs-wizard-card" style={{ overflow: 'hidden' }}>
              <div className="qs-wizard-card-body">
                {errors.submit && (
                  <div className="q-alert q-alert-error" role="alert">
                    <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{errors.submit}</span>
                  </div>
                )}

                {/* STEP 1: CONTACT DETAILS */}
                {currentStep === 1 && (
                  <>
                    <div>
                      <h1 className="q-display-title" style={{ margin: '0 0 0.3rem', fontSize: '1.45rem' }}>
                        Welcome! Let’s verify your contact details
                      </h1>
                      <p className="qs-body" style={{ margin: 0, fontSize: '0.88rem' }}>
                        We’ll send order alerts and payout updates to this mobile number &amp; email.
                      </p>
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.38rem' }}>
                        <label className="qs-label" style={{ margin: 0 }} htmlFor="seller-reg-mobile">
                          Mobile Number <span style={{ color: 'var(--q-error)' }}>*</span>
                        </label>
                        {!cityAdminMode && mobileVerified && (
                          <span className="q-badge q-badge-success">
                            <CheckCircle2 size={12} /> Verified
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
                        <div style={{ flex: '1 1 200px', minWidth: 0, display: 'flex', alignItems: 'stretch' }}>
                          <span
                            style={{
                              padding: '0 0.85rem',
                              display: 'inline-flex',
                              alignItems: 'center',
                              borderRadius: '12px 0 0 12px',
                              border: '1.5px solid var(--qs-border-strong)',
                              borderRight: 'none',
                              background: 'var(--qs-surface-soft)',
                              fontWeight: 800,
                              fontSize: '0.86rem',
                              color: 'var(--qs-text)',
                            }}
                          >
                            +91
                          </span>
                          <input
                            id="seller-reg-mobile"
                            className="qs-input"
                            style={{ borderRadius: '0 12px 12px 0' }}
                            type="tel"
                            inputMode="numeric"
                            maxLength={10}
                            disabled={!cityAdminMode && mobileVerified}
                            value={mobile}
                            onChange={(e) => {
                              setMobile(e.target.value.replace(/\D/g, ''));
                              clearError('mobile');
                              if (otpSent) { setOtpSent(false); setOtp(''); }
                            }}
                            placeholder="Enter 10-digit mobile number"
                          />
                        </div>

                        {!cityAdminMode && !mobileVerified && (
                          <button
                            type="button"
                            className="q-btn q-btn-secondary"
                            style={{ borderRadius: 12, padding: '0 1rem' }}
                            disabled={sendingOtp || mobile.length !== 10}
                            onClick={() => void handleSendOtp()}
                          >
                            {sendingOtp ? <Loader2 size={15} className="animate-spin" /> : otpSent ? 'Resend OTP' : 'Send OTP'}
                          </button>
                        )}
                      </div>
                      {errors.mobile && <p style={{ margin: '0.35rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.mobile}</p>}
                    </div>

                    {otpSent && !mobileVerified && (
                      <div style={{ padding: '0.95rem', borderRadius: 14, background: 'var(--qs-purple-soft)', border: '1px solid var(--qs-purple-border)', display: 'grid', gap: '0.65rem' }}>
                        <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--qs-purple)' }}>
                          Enter 6-digit OTP sent to +91 {mobile}
                        </div>
                        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                          <input
                            className="qs-input"
                            style={{ width: 170, letterSpacing: '0.28em', fontWeight: 800, textAlign: 'center' }}
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={otp}
                            onChange={(e) => { setOtp(e.target.value.replace(/\D/g, '')); clearError('otp'); }}
                            placeholder="••••••"
                          />
                          <button
                            type="button"
                            className="q-btn q-btn-primary"
                            style={{ borderRadius: 12 }}
                            disabled={verifyingOtp || otp.length !== 6}
                            onClick={() => void handleVerifyOtp()}
                          >
                            {verifyingOtp ? <Loader2 size={15} className="animate-spin" /> : 'Verify OTP'}
                          </button>
                        </div>
                        {errors.otp && <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.otp}</p>}
                      </div>
                    )}

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-email">
                        Email Address <span style={{ color: 'var(--q-error)' }}>*</span>
                      </label>
                      <div style={{ position: 'relative' }}>
                        <Mail size={16} style={{ position: 'absolute', left: 13, top: 14, color: 'var(--qs-text-muted)' }} />
                        <input
                          id="seller-reg-email"
                          className="qs-input"
                          style={{ paddingLeft: '2.4rem' }}
                          type="email"
                          value={email}
                          onChange={(e) => { setEmail(e.target.value); clearError('email'); }}
                          placeholder="you@yourbusiness.com"
                        />
                      </div>
                      {errors.email && <p style={{ margin: '0.35rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.email}</p>}
                    </div>
                  </>
                )}

                {/* STEP 2: CATEGORY, TAX & FSSAI */}
                {currentStep === 2 && (
                  <>
                    <div>
                      <h1 className="q-display-title" style={{ margin: '0 0 0.3rem', fontSize: '1.45rem' }}>
                        Category, Tax &amp; FSSAI Details
                      </h1>
                      <p className="qs-body" style={{ margin: 0, fontSize: '0.88rem' }}>
                        Choose your main store category. You can sell across multiple categories with one seller account.
                      </p>
                    </div>

                    <div>
                      <label className="qs-label">
                        Primary Store Category <span style={{ color: 'var(--q-error)' }}>*</span>
                      </label>
                      <select
                        className="qs-select"
                        value={selectedCategory}
                        onChange={(event) => {
                          setSelectedCategory(event.target.value);
                          clearError('fssai');
                        }}
                      >
                        {CATEGORIES.map((cat) => (
                          <option key={cat.id} value={cat.id}>{cat.name}</option>
                        ))}
                      </select>
                      {activeCategoryObj && (
                        <p className="qs-muted" style={{ margin: '0.45rem 0 0', fontSize: '0.76rem', lineHeight: 1.4 }}>
                          {activeCategoryObj.desc}
                        </p>
                      )}
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                        <label className="qs-label" style={{ margin: 0 }}>
                          Tax Registration Type <span style={{ color: 'var(--q-error)' }}>*</span>
                        </label>
                        <div className="qs-seg-row">
                          <button
                            type="button"
                            className={`qs-seg-btn ${taxType === 'GSTIN' ? 'active' : ''}`}
                            onClick={() => { setTaxType('GSTIN'); setTaxVerified(false); setTaxEntityName(''); clearError('taxNumber'); }}
                          >
                            GSTIN (Regular)
                          </button>
                          <button
                            type="button"
                            className={`qs-seg-btn ${taxType === 'UIN' ? 'active' : ''}`}
                            onClick={() => {
                              setTaxType('UIN');
                              setTaxVerified(false);
                              setTaxEntityName('');
                              if (panNumber && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(panNumber)) setPanNumber('');
                              clearError('taxNumber');
                            }}
                          >
                            Enrolment ID / UIN
                          </button>
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '0.55rem' }}>
                        <input
                          className="qs-input"
                          style={{ textTransform: 'uppercase', fontWeight: 700 }}
                          value={taxNumber}
                          onChange={(e) => {
                            const val = e.target.value.toUpperCase().replace(/\s/g, '');
                            setTaxNumber(val);
                            setTaxVerified(false);
                            setTaxEntityName('');
                            if (taxType === 'GSTIN' && val.length >= 12) {
                              const candidatePan = val.slice(2, 12);
                              if (/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(candidatePan)) setPanNumber(candidatePan);
                            }
                            clearError('taxNumber');
                          }}
                          placeholder={taxType === 'GSTIN' ? 'Enter 15-character GSTIN (e.g., 23AABCU9603R1ZM)' : 'Enter GST Enrolment ID (e.g., 232600158670ESD)'}
                        />
                        <button
                          type="button"
                          className="q-btn q-btn-secondary"
                          style={{ borderRadius: 12, padding: '0 1rem' }}
                          disabled={verifyingTax || !taxNumber.trim()}
                          onClick={() => void handleVerifyTax()}
                        >
                          {verifyingTax ? <Loader2 size={15} className="animate-spin" /> : taxVerified ? <><CheckCircle2 size={14} /> Verified</> : 'Verify'}
                        </button>
                      </div>
                      {taxVerified && taxEntityName && (
                        <div className="qs-verified-box" style={{ marginTop: '0.55rem' }}>
                          <CheckCircle2 size={15} /> {taxEntityName}
                        </div>
                      )}
                      {errors.taxNumber && <p style={{ margin: '0.35rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.taxNumber}</p>}
                    </div>

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-pan">
                        Permanent Account Number (PAN) <span style={{ color: 'var(--q-error)' }}>*</span>
                      </label>
                      <input
                        id="seller-reg-pan"
                        className="qs-input"
                        style={{ textTransform: 'uppercase', fontWeight: 700 }}
                        maxLength={10}
                        value={panNumber}
                        onChange={(e) => { setPanNumber(e.target.value.toUpperCase().replace(/\s/g, '')); clearError('panNumber'); }}
                        placeholder="e.g., ABCDE1234F"
                      />
                      {errors.panNumber && <p style={{ margin: '0.35rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.panNumber}</p>}
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.38rem' }}>
                        <label className="qs-label" style={{ margin: 0 }} htmlFor="seller-reg-fssai">
                          FSSAI License Number (14 digits){isFoodCategory && <span style={{ color: 'var(--q-error)' }}> *</span>}
                        </label>
                        <span className={`q-badge ${isFoodCategory ? 'q-badge-error' : 'q-badge-not_configured'}`}>
                          {isFoodCategory ? 'Mandatory' : 'Optional'}
                        </span>
                      </div>
                      <input
                        id="seller-reg-fssai"
                        className="qs-input"
                        inputMode="numeric"
                        maxLength={14}
                        required={isFoodCategory}
                        value={fssai}
                        onChange={(e) => { setFssai(e.target.value.replace(/\D/g, '')); clearError('fssai'); }}
                        placeholder="Enter 14-digit FSSAI number"
                      />
                      <p className="qs-muted" style={{ margin: '0.3rem 0 0', fontSize: '0.75rem' }}>
                        {isFoodCategory
                          ? 'Mandatory by Indian food safety regulations (FSSAI) for all Grocery & Food products.'
                          : 'Optional for non-food stores; mandatory if you list any Food or Grocery products.'}
                      </p>
                      {errors.fssai && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.fssai}</p>}
                    </div>
                  </>
                )}

                {/* STEP 3: PICKUP ADDRESS */}
                {currentStep === 3 && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <div>
                        <h1 className="q-display-title" style={{ margin: '0 0 0.25rem', fontSize: '1.45rem' }}>
                          Pickup Address
                        </h1>
                        <p className="qs-body" style={{ margin: 0, fontSize: '0.86rem' }}>
                          Couriers will pick up dispatched customer orders from this address.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="q-btn q-btn-secondary q-btn-sm"
                        disabled={locatingGps}
                        onClick={handleDetectLocation}
                      >
                        {locatingGps ? <Loader2 size={14} className="animate-spin" /> : <LocateFixed size={14} />}
                        <span>Use Current Location</span>
                      </button>
                    </div>

                    {gpsStatus && (
                      <div className="q-alert q-alert-brand" style={{ padding: '0.6rem 0.85rem', fontSize: '0.8rem' }}>
                        <span>{gpsStatus}</span>
                      </div>
                    )}

                    <div>
                      <label className="qs-label">Address Type</label>
                      <div className="qs-seg-row">
                        {([
                          ['shop', 'Shop / Commercial Store'],
                          ['warehouse', 'Warehouse / Godown'],
                          ['home', 'Home / Workshop'],
                        ] as const).map(([val, lbl]) => (
                          <button
                            key={val}
                            type="button"
                            className={`qs-seg-btn ${addressType === val ? 'active' : ''}`}
                            onClick={() => setAddressType(val)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.38rem' }}>
                        <label className="qs-label" style={{ margin: 0 }} htmlFor="seller-reg-pin">
                          Pincode <span style={{ color: 'var(--q-error)' }}>*</span>
                        </label>
                        {pincodeVerified && <span className="q-badge q-badge-success"><CheckCircle2 size={12} /> Serviceable Pincode</span>}
                      </div>
                      <input
                        id="seller-reg-pin"
                        className="qs-input"
                        inputMode="numeric"
                        maxLength={6}
                        value={pincode}
                        onChange={(e) => handlePincodeChange(e.target.value)}
                        placeholder="6-digit Indian Pincode"
                      />
                      {errors.pincode && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.pincode}</p>}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.85rem' }}>
                      <div>
                        <label className="qs-label" htmlFor="seller-reg-city">City / District *</label>
                        <input
                          id="seller-reg-city"
                          className="qs-input"
                          value={city}
                          onChange={(e) => { setCity(e.target.value); clearError('city'); }}
                          placeholder="e.g., Damoh"
                        />
                        {errors.city && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.city}</p>}
                      </div>

                      <div>
                        <label className="qs-label" htmlFor="seller-reg-state">State *</label>
                        <select
                          id="seller-reg-state"
                          className="qs-select"
                          value={stateName}
                          onChange={(e) => { setStateName(e.target.value); clearError('stateName'); }}
                        >
                          <option value="">Select State</option>
                          {INDIAN_STATES.map((st) => <option key={st} value={st}>{st}</option>)}
                        </select>
                        {errors.stateName && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.stateName}</p>}
                      </div>
                    </div>

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-bldg">Building, Flat, Shop No., Floor *</label>
                      <input
                        id="seller-reg-bldg"
                        className="qs-input"
                        value={building}
                        onChange={(e) => { setBuilding(e.target.value); clearError('building'); }}
                        placeholder="e.g., Shop 14, Ground Floor, Main Market"
                      />
                      {errors.building && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.building}</p>}
                    </div>

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-street">Road, Street, Area, Colony *</label>
                      <input
                        id="seller-reg-street"
                        className="qs-input"
                        value={street}
                        onChange={(e) => { setStreet(e.target.value); clearError('street'); }}
                        placeholder="e.g., Station Road, Pathani Mohalla"
                      />
                      {errors.street && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.street}</p>}
                    </div>

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-landmark">Landmark (Optional)</label>
                      <input
                        id="seller-reg-landmark"
                        className="qs-input"
                        value={landmark}
                        onChange={(e) => setLandmark(e.target.value)}
                        placeholder="Helps pickup courier find your shop"
                      />
                    </div>
                  </>
                )}

                {/* STEP 4: BANK DETAILS FOR PAYOUTS */}
                {currentStep === 4 && (
                  <>
                    <div>
                      <h1 className="q-display-title" style={{ margin: '0 0 0.3rem', fontSize: '1.45rem' }}>
                        Bank Details for Payouts
                      </h1>
                      <p className="qs-body" style={{ margin: 0, fontSize: '0.86rem' }}>
                        Your order earnings are settled securely to this bank account (encrypted at rest).
                      </p>
                    </div>

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-holder">Account Holder Name *</label>
                      <input
                        id="seller-reg-holder"
                        className="qs-input"
                        value={accountHolderName}
                        onChange={(e) => { setAccountHolderName(e.target.value); clearError('accountHolderName'); }}
                        placeholder="Exact name as registered with bank"
                      />
                      {errors.accountHolderName && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.accountHolderName}</p>}
                    </div>

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-acct">Bank Account Number *</label>
                      <input
                        id="seller-reg-acct"
                        className="qs-input"
                        type="password"
                        inputMode="numeric"
                        maxLength={18}
                        value={accountNumber}
                        onChange={(e) => { setAccountNumber(e.target.value.replace(/\D/g, '')); clearError('accountNumber'); }}
                        placeholder="Enter 9–18 digit account number"
                      />
                      {errors.accountNumber && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.accountNumber}</p>}
                    </div>

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-acct2">Confirm Account Number *</label>
                      <input
                        id="seller-reg-acct2"
                        className="qs-input"
                        inputMode="numeric"
                        maxLength={18}
                        value={confirmAccountNumber}
                        onChange={(e) => { setConfirmAccountNumber(e.target.value.replace(/\D/g, '')); clearError('confirmAccountNumber'); }}
                        placeholder="Re-enter account number"
                      />
                      {errors.confirmAccountNumber && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.confirmAccountNumber}</p>}
                    </div>

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-ifsc">IFSC Code *</label>
                      <div style={{ display: 'flex', gap: '0.55rem' }}>
                        <input
                          id="seller-reg-ifsc"
                          className="qs-input"
                          style={{ textTransform: 'uppercase', fontWeight: 700 }}
                          maxLength={11}
                          value={ifsc}
                          onChange={(e) => {
                            setIfsc(e.target.value.toUpperCase().replace(/\s/g, ''));
                            setBankVerified(false);
                            setVerifiedBranch('');
                            clearError('ifsc');
                          }}
                          placeholder="e.g., SBIN0006675"
                        />
                        <button
                          type="button"
                          className="q-btn q-btn-secondary"
                          style={{ borderRadius: 12, padding: '0 1rem' }}
                          disabled={verifyingBank || ifsc.trim().length !== 11}
                          onClick={() => void handleVerifyIfsc()}
                        >
                          {verifyingBank ? <Loader2 size={15} className="animate-spin" /> : bankVerified ? <><CheckCircle2 size={14} /> Verified</> : 'Verify'}
                        </button>
                      </div>
                      {bankVerified && verifiedBranch && (
                        <div className="qs-verified-box" style={{ marginTop: '0.6rem' }}>
                          <Landmark size={15} /> {verifiedBranch}
                        </div>
                      )}
                      {errors.ifsc && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.ifsc}</p>}
                    </div>
                  </>
                )}

                {/* STEP 5: STORE PROFILE & OPERATING HOURS */}
                {currentStep === 5 && (
                  <>
                    <div>
                      <h1 className="q-display-title" style={{ margin: '0 0 0.3rem', fontSize: '1.45rem' }}>
                        Store Profile &amp; Operating Hours
                      </h1>
                      <p className="qs-body" style={{ margin: 0, fontSize: '0.86rem' }}>
                        Customize how buyers see your shop and when couriers can schedule pickups.
                      </p>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        style={{
                          width: 68,
                          height: 68,
                          borderRadius: 999,
                          background: 'var(--qs-purple-bright)',
                          color: '#FFFFFF',
                          border: '2px solid var(--qs-purple-border)',
                          fontWeight: 800,
                          fontSize: '1.25rem',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          position: 'relative',
                          overflow: 'hidden',
                          flexShrink: 0,
                        }}
                        title="Upload store logo"
                      >
                        {avatarPreview ? (
                          <img src={avatarPreview} alt="Store logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          initials
                        )}
                        <span style={{ position: 'absolute', right: 2, bottom: 2, background: 'rgba(0,0,0,0.65)', borderRadius: 999, padding: 3, display: 'inline-flex' }}>
                          <Camera size={11} />
                        </span>
                      </button>
                      <input ref={fileInputRef} type="file" accept="image/*" hidden onChange={handleAvatarUpload} />

                      <div style={{ flex: 1, display: 'grid', gap: '0.7rem' }}>
                        <div>
                          <label className="qs-label" htmlFor="seller-reg-store">Store Name *</label>
                          <input
                            id="seller-reg-store"
                            className="qs-input"
                            value={storeName}
                            onChange={(e) => { setStoreName(e.target.value); clearError('storeName'); }}
                            placeholder="e.g., GreenBasket Fresh Mart"
                          />
                          {errors.storeName && <p style={{ margin: '0.25rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.storeName}</p>}
                        </div>

                        <div>
                          <label className="qs-label" htmlFor="seller-reg-owner">Owner Full Name *</label>
                          <input
                            id="seller-reg-owner"
                            className="qs-input"
                            value={ownerName}
                            onChange={(e) => { setOwnerName(e.target.value); clearError('ownerName'); }}
                            placeholder="e.g., Aarav Sharma"
                          />
                          {errors.ownerName && <p style={{ margin: '0.25rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.ownerName}</p>}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="qs-label" htmlFor="seller-reg-bio">Store Information (Optional)</label>
                      <textarea
                        id="seller-reg-bio"
                        className="qs-textarea"
                        value={storeDescription}
                        onChange={(e) => setStoreDescription(e.target.value)}
                        placeholder="Describe what your local store specializes in..."
                      />
                    </div>

                    <div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.84rem', fontWeight: 800, marginBottom: '0.6rem' }}>
                        <Clock size={15} style={{ color: 'var(--qs-purple)' }} />
                        <span>Store Operating Hours</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
                        <div>
                          <label className="qs-label" htmlFor="seller-open-time">Opening Time</label>
                          <input
                            id="seller-open-time"
                            className="qs-input"
                            type="time"
                            value={openTime}
                            onChange={(e) => setOpenTime(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="qs-label" htmlFor="seller-close-time">Closing Time</label>
                          <input
                            id="seller-close-time"
                            className="qs-input"
                            type="time"
                            value={closeTime}
                            onChange={(e) => setCloseTime(e.target.value)}
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="qs-label">Open Days for Order Pickup</label>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                        {DAYS_OF_WEEK.map((day) => (
                          <button
                            key={day}
                            type="button"
                            className={`qs-day-pill ${openDays.includes(day) ? 'active' : ''}`}
                            onClick={() => toggleDay(day)}
                          >
                            {day}
                          </button>
                        ))}
                      </div>
                      {errors.openDays && <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.openDays}</p>}
                    </div>

                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem', fontSize: '0.82rem', color: 'var(--qs-text-body)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={declarationAccepted}
                        onChange={(e) => { setDeclarationAccepted(e.target.checked); clearError('declaration'); }}
                        style={{ marginTop: 3 }}
                      />
                      <span>
                        I confirm that the business, tax, and bank details provided are accurate, accept Quicky's category-based commission policy (rates are set by Quicky, not selected by Sellers), and agree to the{' '}
                        <Link to="/seller-policies" target="_blank" rel="noreferrer" style={{ color: 'var(--qs-purple)', fontWeight: 700, textDecoration: 'underline' }}>
                          Quicky Seller Policies
                        </Link>{' '}
                        &amp;{' '}
                        <Link to="/terms" target="_blank" rel="noreferrer" style={{ color: 'var(--qs-purple)', fontWeight: 700, textDecoration: 'underline' }}>
                          Terms
                        </Link>
                        .
                      </span>
                    </label>
                    {errors.declaration && <p style={{ margin: '-0.5rem 0 0', fontSize: '0.78rem', color: 'var(--q-error)' }}>{errors.declaration}</p>}
                  </>
                )}
              </div>

              {/* Card Action Footer */}
              <div
                style={{
                  padding: '1rem 1.5rem',
                  borderTop: '1px solid var(--qs-border)',
                  background: 'var(--qs-surface-soft)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: currentStep > 1 ? 'space-between' : 'flex-end',
                  gap: '0.75rem',
                }}
              >
                {currentStep > 1 && (
                  <button
                    type="button"
                    className="q-btn q-btn-secondary"
                    onClick={() => { setErrors({}); setCurrentStep((s) => s - 1); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  >
                    <ChevronLeft size={16} />
                    <span>Back</span>
                  </button>
                )}

                <button
                  type="button"
                  className="q-btn q-btn-primary"
                  style={currentStep === 5 ? { flex: 1, maxWidth: 320 } : undefined}
                  disabled={isSubmitting}
                  onClick={() => void handleContinueOrSubmit()}
                >
                  {isSubmitting ? (
                    <><Loader2 size={16} className="animate-spin" /> Submitting…</>
                  ) : currentStep === 5 ? (
                    <span>{cityAdminMode ? 'Onboard & Activate Seller' : 'Submit for City Admin Approval'}</span>
                  ) : (
                    <><span>Continue</span><ChevronRight size={16} /></>
                  )}
                </button>
              </div>
            </section>
          </>
        ) : (
          /* Success Screen */
          submittedPendingApproval ? (
            <section className="qs-card" style={{ padding: '2.25rem 1.75rem', textAlign: 'center', display: 'grid', gap: '1rem', justifyItems: 'center' }}>
              <div style={{ width: 64, height: 64, borderRadius: 999, background: 'var(--q-warning-bg, rgba(245, 158, 11, 0.14))', color: 'var(--q-warning, #d97706)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Clock size={34} />
              </div>
              <span className="q-badge" style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#d97706', fontWeight: 700 }}>
                Pending City Admin Approval
              </span>
              <h1 className="q-display-title" style={{ margin: 0, fontSize: '1.6rem' }}>
                Application Submitted for {storeName}
              </h1>
              <p className="qs-body" style={{ margin: 0, maxWidth: 480, fontSize: '0.92rem', lineHeight: 1.6 }}>
                Your shop details, tax{isFoodCategory ? ' & FSSAI' : ''} verification info, and bank payout details have been sent to your City Admin in <strong>{city}</strong>. Your <strong>Seller role activates only after City Admin approval</strong> — you can continue using Quicky as a Customer until then.
              </p>
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center', marginTop: '0.5rem' }}>
                <button type="button" className="q-btn q-btn-primary q-btn-lg" onClick={() => navigate('/account')}>
                  <span>Go to My Account</span>
                  <ArrowRight size={16} />
                </button>
                <button type="button" className="q-btn q-btn-secondary q-btn-lg" onClick={() => navigate('/')}>
                  <span>Continue Shopping</span>
                </button>
              </div>
            </section>
          ) : (
            <section className="qs-card" style={{ padding: '2.25rem 1.75rem', textAlign: 'center', display: 'grid', gap: '1rem', justifyItems: 'center' }}>
              <div style={{ width: 64, height: 64, borderRadius: 999, background: 'var(--q-success-bg)', color: 'var(--q-success)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <CheckCircle2 size={34} />
              </div>
              <h1 className="q-display-title" style={{ margin: 0, fontSize: '1.7rem' }}>
                Welcome to Quicky Seller, {storeName}!
              </h1>
              <p className="qs-body" style={{ margin: 0, maxWidth: 440, fontSize: '0.92rem', lineHeight: 1.6 }}>
                Your seller profile, encrypted bank payout account, and operating hours are saved. You can now add products and manage local orders from your Quicky Seller Dashboard.
              </p>
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center', marginTop: '0.5rem' }}>
                <button type="button" className="q-btn q-btn-primary q-btn-lg" onClick={() => navigate('/seller')}>
                  <Building2 size={17} />
                  <span>Open Seller Dashboard</span>
                  <ArrowRight size={16} />
                </button>
                <button type="button" className="q-btn q-btn-secondary q-btn-lg" onClick={() => navigate('/seller/products/new')}>
                  <span>+ Add First Product</span>
                </button>
              </div>
            </section>
          )
        )}
      </main>
    </div>
  );
}
