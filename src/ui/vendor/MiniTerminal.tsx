import { useState } from 'react';
import { runCommand, type TerminalContext } from '../../core/vendors';

interface Line { prompt: string; output: string }

export function MiniTerminal({ hostname, context }: { hostname: string; context: TerminalContext }) {
  const [value, setValue] = useState('');
  const [history, setHistory] = useState<Line[]>([]);
  const prompt = `${hostname}#`;

  const submit = () => {
    const cmd = value.trim();
    if (!cmd) return;
    setHistory((h) => [...h, { prompt: `${prompt} ${cmd}`, output: runCommand(cmd, context).output }]);
    setValue('');
  };

  return (
    <section aria-label="Verificación" className="space-y-2">
      <div className="max-h-80 overflow-auto rounded bg-slate-950 p-3 font-mono text-xs text-slate-100">
        {history.length === 0 && <p className="text-slate-400">Escribe "help" para ver los comandos.</p>}
        {history.map((l, i) => (
          <div key={i} className="mb-2">
            <div className="text-emerald-300">{l.prompt}</div>
            <pre className="whitespace-pre-wrap">{l.output}</pre>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          aria-label="Comando"
          className="flex-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 font-mono text-sm text-slate-100"
          placeholder="show spanning-tree"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
        <button type="button" onClick={submit} className="rounded bg-cyan-500 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400">
          Ejecutar
        </button>
      </div>
    </section>
  );
}
