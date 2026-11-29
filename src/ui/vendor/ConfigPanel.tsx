import { DidacticNotice } from './DidacticNotice';
import type { TplinkGuide } from '../../core/vendors';

interface Props {
  ciscoText: string | null;
  guide?: TplinkGuide;
}

export function ConfigPanel({ ciscoText, guide }: Props) {
  return (
    <section aria-label="Configuración generada" className="space-y-3">
      <DidacticNotice />
      {ciscoText !== null && (
        <pre className="overflow-x-auto rounded bg-slate-950 p-3 text-xs leading-relaxed text-slate-100">{ciscoText}</pre>
      )}
      {guide && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-slate-100">{guide.title}</h3>
          <p className="text-xs text-slate-400">{guide.notice}</p>
          {guide.notApplicable ? (
            <p className="text-sm text-slate-400">Este tema no aplica a este equipo.</p>
          ) : (
            <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-200">
              {guide.steps.map((s, i) => (
                <li key={i}>
                  {s.text}
                  {s.path && <span className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-xs">{s.path}</span>}
                  {s.confidence === 'pending' && <span className="ml-1 text-xs text-amber-300">(por verificar)</span>}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {ciscoText === null && !guide && (
        <p className="text-sm text-slate-400">Este dispositivo no tiene un dialecto de configuración asociado.</p>
      )}
    </section>
  );
}
