import { useState } from 'react';
import { parseRoster } from '../../utils/rosterCsv';

export function RosterImport({ max, onApply }: { max: number; onApply: (names: string[]) => void }) {
  const [names, setNames] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  return (
    <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 text-sm">
      <label className="block font-semibold">
        Import co-travellers from CSV
        <input type="file" accept=".csv,text/csv" disabled={loading || max < 1}
          className="mt-2 block w-full min-w-0 text-xs file:min-h-[44px] file:rounded-lg file:border-0 file:px-3"
          onChange={async event => {
            const file = event.currentTarget.files?.[0];
            if (!file) return;
            event.currentTarget.value = '';
            setLoading(true);
            setNames([]);
            setError('');
            try {
              if (file.size > 32768) throw new Error('Choose a CSV under 32 KB.');
              setNames(parseRoster(await file.text(), max));
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Unable to read this file.');
            } finally {
              setLoading(false);
            }
          }} />
      </label>
      <p>Leave out the lead. Use one column named fullName, up to {max} additional travellers.</p>
      <a className="inline-block py-2 underline" download="co-travellers.csv" href="data:text/csv;charset=utf-8,fullName%0D%0A">Download blank template</a>
      {error && <p role="alert" className="text-error">{error}</p>}
      {names.length > 0 && (
        <div>
          <ol start={2} className="list-inside list-decimal break-words">{names.map((name, i) => <li key={i}>{name}</li>)}</ol>
          <p className="my-2">Applying replaces all co-traveller names, dates of birth and IDs. Review the new total before booking.</p>
          <button type="button" disabled={names.length > max} className="min-h-[44px] rounded-xl bg-admin-green-800 px-3 text-white"
            onClick={() => { onApply(names); setNames([]); }}>Apply roster · {names.length + 1} seats</button>
          <button type="button" className="min-h-[44px] px-3" onClick={() => setNames([])}>Discard preview</button>
        </div>
      )}
    </div>
  );
}
