'use client';

export interface PollDraft {
  question: string;
  options: string[];
  multiple: boolean;
  /** Fecha y hora local (input datetime-local) o vacío. */
  closesAt: string;
}

export const EMPTY_POLL: PollDraft = { question: '', options: ['', ''], multiple: false, closesAt: '' };

/** Lo que se envía a la API (sin opciones vacías; la fecha en ISO). */
export function pollPayload(poll: PollDraft) {
  return {
    question: poll.question,
    options: poll.options.map((option) => option.trim()).filter(Boolean),
    multiple: poll.multiple,
    closesAt: poll.closesAt ? new Date(poll.closesAt).toISOString() : null,
  };
}

/** Encuesta del tema nuevo: pregunta, de 2 a 20 opciones, respuesta múltiple y cierre opcional. */
export function PollBuilder({ value, onChange }: { value: PollDraft; onChange: (poll: PollDraft) => void }) {
  const setOption = (index: number, text: string) =>
    onChange({ ...value, options: value.options.map((option, i) => (i === index ? text : option)) });
  return (
    <div className="poll-builder">
      <label>
        Pregunta
        <input required maxLength={300} value={value.question} onChange={(e) => onChange({ ...value, question: e.target.value })} />
      </label>
      {value.options.map((option, index) => (
        <div key={index} className="row-actions">
          <label style={{ flex: 1 }}>
            Opción {index + 1}
            <input maxLength={200} value={option} onChange={(e) => setOption(index, e.target.value)} />
          </label>
          {value.options.length > 2 && (
            <button
              type="button"
              className="secondary small"
              onClick={() => onChange({ ...value, options: value.options.filter((_, i) => i !== index) })}
            >
              Quitar
            </button>
          )}
        </div>
      ))}
      {value.options.length < 20 && (
        <p>
          <button type="button" className="secondary small" onClick={() => onChange({ ...value, options: [...value.options, ''] })}>
            Añadir opción
          </button>
        </p>
      )}
      <label className="split-pick">
        <input type="checkbox" checked={value.multiple} onChange={(e) => onChange({ ...value, multiple: e.target.checked })} /> Se
        pueden elegir varias opciones
      </label>
      <label>
        Se cierra (opcional)
        <input type="datetime-local" value={value.closesAt} onChange={(e) => onChange({ ...value, closesAt: e.target.value })} />
      </label>
    </div>
  );
}
