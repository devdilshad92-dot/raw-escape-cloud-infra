import { fireEvent } from '@testing-library/react';

/** Fill the lead traveller's emergency contact, which checkout needs before it reserves. */
export function fillEmergencyContact() {
  const fields = { name: 'Ravi Menon', phone: '+919845000099', relationship: 'Brother' };
  for (const [key, value] of Object.entries(fields)) {
    const input = document.getElementById(`checkout-emergency-${key}`) as HTMLInputElement;
    fireEvent.change(input, { target: { value } });
  }
}
