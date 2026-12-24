import type { OrganizationKind } from '../services/organizationsApi';

export const ORG_INPUT =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900';

export const KIND_LABEL: Record<OrganizationKind, string> = {
  COLLEGE: 'College',
  COMPANY: 'Company',
};
