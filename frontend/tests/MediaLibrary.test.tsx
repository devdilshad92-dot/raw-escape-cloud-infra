import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminMediaLibrarySection } from '../src/components/admin/AdminMediaLibrarySection';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AdminMediaLibrarySection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('disables delete while an asset is referenced and saves alt text', async () => {
    let savedPatch: Record<string, unknown> | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/media/asset-1/usage')) {
        return json({
          assetId: 'asset-1',
          url: 'https://cdn.example.com/peak.webp',
          usages: [{ resourceType: 'TRIP', resourceId: 't-1', label: 'Netravathi Peak', field: 'coverImageUrl' }],
        });
      }
      if (url.includes('/api/admin/media/asset-1') && init?.method === 'PATCH') {
        savedPatch = JSON.parse(String(init.body));
        return json({
          id: 'asset-1',
          objectKey: 'public/peak.webp',
          url: 'https://cdn.example.com/peak.webp',
          contentType: 'image/webp',
          size: 45000,
          width: 1200,
          height: 800,
          altText: savedPatch?.altText ?? '',
          tags: savedPatch?.tags ?? [],
          uploadedBy: null,
          createdAt: '2026-12-01T00:00:00Z',
        });
      }
      if (url.includes('/api/admin/media')) {
        return json([
          {
            id: 'asset-1',
            objectKey: 'public/peak.webp',
            url: 'https://cdn.example.com/peak.webp',
            contentType: 'image/webp',
            size: 45000,
            width: 1200,
            height: 800,
            altText: 'Peak sunrise',
            tags: ['winter'],
            uploadedBy: null,
            createdAt: '2026-12-01T00:00:00Z',
          },
        ]);
      }
      return json({}, 404);
    });

    render(<AdminMediaLibrarySection getToken={async () => 'tok'} />);

    fireEvent.click(await screen.findByText('Peak sunrise'));

    expect(await screen.findByText('Netravathi Peak')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /delete asset/i })).toBeDisabled();
    expect(screen.getByText(/cannot delete while in use/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/alt text/i), {
      target: { value: 'Golden hour at summit' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save details/i }));

    await waitFor(() => expect(savedPatch).toBeDefined());
    expect((savedPatch as { altText: string }).altText).toBe('Golden hour at summit');
    // Untouched photos keep the centre; both halves always travel together.
    expect(savedPatch).toMatchObject({ focalX: null, focalY: null });
  });

  it('keeps delete off when the usage check fails', async () => {
    const asset = {
      id: 'asset-1', objectKey: 'public/peak.webp', url: 'https://cdn.example.com/peak.webp',
      contentType: 'image/webp', size: 45000, width: 1, height: 1, altText: 'Peak sunrise',
      tags: [], uploadedBy: null, createdAt: '2026-12-01T00:00:00Z',
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).includes('/usage') ? json({}, 500) : json([asset]),
    );
    render(<AdminMediaLibrarySection getToken={async () => 'tok'} />);
    fireEvent.click(await screen.findByText('Peak sunrise'));
    expect(await screen.findByText(/could not check where/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /delete asset/i })).toBeDisabled();
  });
});
