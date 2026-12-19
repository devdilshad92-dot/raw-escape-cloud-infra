import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { StaffWaiverPanel } from '../src/components/admin/bookings/StaffWaiverPanel';
import { WaiverEditor } from '../src/components/admin/insights/WaiverEditor';
import { BookingWaiverCard } from '../src/components/booking/BookingWaiverCard';
import type { BookingReservation } from '../src/types/booking';
import type { BookingWaivers, WaiverTraveler } from '../src/types/waiver';
import { isUnder18 } from '../src/utils/waiver';

const WAIVER = {
  id: 'w-1',
  version: 1,
  title: 'Test waiver',
  body: 'Example text for tests only.',
  guardianStatement: 'Example guardian text.',
};
const person = (over: Partial<WaiverTraveler>): WaiverTraveler => ({
  travelerId: 't-1',
  fullName: 'Asha Menon',
  signed: false,
  signedAt: null,
  needsNewSignature: false,
  isMinor: false,
  ...over,
});
const status = (travelers: WaiverTraveler[], over: Partial<BookingWaivers> = {}) => ({
  waiver: WAIVER,
  canSign: true,
  unnamedSeats: 0,
  travelers,
  ...over,
});
const BOOKING = {
  publicReference: 'RE-W1',
  batch: { startDate: '2099-06-01' },
  travelers: [{ id: 't-1', fullName: 'Asha Menon', dob: null, age: 30 }],
} as unknown as BookingReservation;

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'Content-Type': 'application/json' },
  });

function mockApi(handler: (url: string, init?: RequestInit) => Response) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input, init) => handler(String(input), init));
}
const card = (onLoaded = vi.fn()) => {
  render(<BookingWaiverCard booking={BOOKING} auth={{ token: 'tok' }} onLoaded={onLoaded} />);
  return onLoaded;
};
const sent = (spy: ReturnType<typeof mockApi>) =>
  spy.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => ({ url: String(url), init, body: JSON.parse(String(init?.body)) }));

beforeAll(() => {
  // jsdom has no pointer events; a mouse event with a pointer id is close enough.
  class TestPointerEvent extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  if (!window.PointerEvent) vi.stubGlobal('PointerEvent', TestPointerEvent);
});
afterEach(() => vi.restoreAllMocks());

describe('signing a waiver', () => {
  it('shows nothing while no waiver is in use', async () => {
    mockApi(() => json(status([], { waiver: null })));
    const onLoaded = card();
    await waitFor(() => expect(onLoaded).toHaveBeenCalledWith(false));
    expect(screen.queryByText('Trek waiver')).not.toBeInTheDocument();
  });

  it('lets an adult agree, then sign by drawing', async () => {
    const spy = mockApi((_url, init) =>
      json(status([person({ signed: init?.method === 'POST' })])),
    );
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign for Asha Menon' }));
    const form = screen.getByRole('form', { name: 'Waiver for Asha Menon' });
    expect(within(form).getByText(/Example text for tests only/)).toBeInTheDocument();
    const submit = within(form).getByRole('button', { name: 'Sign waiver' });
    fireEvent.click(submit);
    expect(within(form).getByRole('alert')).toHaveTextContent('Tick the box');
    fireEvent.click(within(form).getByRole('checkbox'));
    fireEvent.click(submit);
    expect(within(form).getByRole('alert')).toHaveTextContent('Draw a signature');

    const pad = within(form).getByRole('img', { name: 'Signature of Asha Menon' });
    vi.spyOn(pad, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 500,
      height: 200,
    } as DOMRect);
    fireEvent.pointerDown(pad, { pointerId: 1, clientX: 10, clientY: 10 });
    for (let i = 1; i <= 9; i += 1) {
      fireEvent.pointerMove(pad, { pointerId: 1, clientX: 10 + i * 10, clientY: 10 + i });
    }
    fireEvent.pointerUp(pad, { pointerId: 1 });
    fireEvent.click(submit);
    expect(await screen.findByRole('status')).toHaveTextContent('Waiver signed for Asha Menon.');
    expect(screen.getByRole('button', { name: 'Signed copy for Asha Menon' })).toBeInTheDocument();

    const [call] = sent(spy);
    expect(call.url).toContain('/api/public/bookings/RE-W1/travelers/t-1/waiver');
    expect(new Headers(call.init?.headers).get('X-Booking-Token')).toBe('tok');
    expect(call.body).toMatchObject({
      waiverId: 'w-1',
      agreed: true,
      signerName: 'Asha Menon',
      signatureKind: 'DRAWN',
      dateOfBirth: null,
      guardianPhone: null,
    });
    expect(call.body.strokes).toHaveLength(1);
    expect(call.body.strokes[0].every(Number.isInteger)).toBe(true);
    expect(call.body.strokes[0].length).toBe(20);
  });

  it('asks for a birth date, then a guardian when the traveller is under 18', async () => {
    let tries = 0;
    const spy = mockApi((_url, init) => {
      if (init?.method !== 'POST') return json(status([person({ isMinor: null })]));
      tries += 1;
      return tries === 1
        ? json({ error: { code: 'signer_mismatch', message: 'Use the guardian’s own name.' } }, 422)
        : json(status([person({ isMinor: true, signed: true })]));
    });
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign for Asha Menon' }));
    fireEvent.change(screen.getByLabelText('Date of birth of Asha Menon'), {
      target: { value: '2085-01-01' },
    });
    expect(screen.getByText(/Example guardian text/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Type name' }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Sign waiver' }));
    expect(screen.getByRole('alert')).toHaveTextContent("Enter the parent or guardian's name.");
    fireEvent.change(screen.getByLabelText("Parent or guardian's full name"), {
      target: { value: 'Sita Menon' },
    });
    fireEvent.change(screen.getByLabelText('Relationship'), { target: { value: 'Mother' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '9845000003' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign waiver' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Use the guardian’s own name.');
    // Nothing typed is lost after a refusal.
    expect(screen.getByLabelText('Relationship')).toHaveValue('Mother');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign waiver' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Sign waiver' }));
    expect(await screen.findByRole('status')).toBeInTheDocument();
    expect(sent(spy)[1].body).toMatchObject({
      signerName: 'Sita Menon',
      signatureKind: 'TYPED',
      strokes: [],
      dateOfBirth: '2085-01-01',
      guardianRelationship: 'Mother',
      guardianPhone: '9845000003',
    });
  });

  it('counts age on the day the trek starts', () => {
    expect(isUnder18('2008-06-02', '2026-06-01')).toBe(true);
    expect(isUnder18('2008-06-01', '2026-06-01')).toBe(false);
  });
});

describe('staff waivers', () => {
  it('shows progress but no signing once it is closed', async () => {
    mockApi(() =>
      json(
        status([person({ signed: true }), person({ travelerId: 't-2', fullName: 'Ravi Das' })], {
          canSign: false,
          unnamedSeats: 1,
        }),
      ),
    );
    render(
      <StaffWaiverPanel bookingId="bk-1" trekStart="2026-06-01" getToken={async () => 'tok'} />,
    );
    expect(await screen.findByText('Signing is closed for this booking.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Signed copy for Asha Menon' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign for/ })).not.toBeInTheDocument();
    expect(screen.getByText(/1 seat has no name yet/)).toBeInTheDocument();
  });

  it('starts with blank wording and publishes only after a second step', async () => {
    const draft = {
      ...WAIVER,
      version: null,
      status: 'DRAFT',
      publishedAt: null,
      signatureCount: 0,
    };
    let list: unknown[] = [];
    const spy = mockApi((url, init) => {
      if (init?.method === 'POST') {
        list = [url.endsWith('/publish') ? { ...draft, version: 1, status: 'PUBLISHED' } : draft];
        return json(list[0], 201);
      }
      return json(list);
    });
    render(<WaiverEditor getToken={async () => 'tok'} />);
    expect(await screen.findByText(/No waiver is in use/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Write a waiver draft' }));
    const body = screen.getByLabelText(/Waiver text/);
    expect(body).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Test waiver' } });
    fireEvent.change(body, { target: { value: 'x'.repeat(100) } });
    fireEvent.change(screen.getByLabelText(/What a parent/), { target: { value: 'y'.repeat(20) } });
    fireEvent.submit(screen.getByRole('form', { name: 'Waiver draft' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Publish…' }));
    expect(sent(spy)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Publish this waiver' }));
    expect(await screen.findByText('In use')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });
});
