export const ALLOWED_SERVICEABLE_PINCODE = '470661';

export const PINCODE_NOT_SERVICEABLE_MESSAGE =
  'Quicky is not providing services here.';

export function isServiceablePincode(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim() === ALLOWED_SERVICEABLE_PINCODE;
}
