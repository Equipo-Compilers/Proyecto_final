export const DIDACTIC_NOTICE =
  'Aproximación didáctica; no sustituye Packet Tracer ni pruebas en equipo real.';

export function DidacticNotice() {
  return (
    <p role="note" className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
      {DIDACTIC_NOTICE}
    </p>
  );
}
