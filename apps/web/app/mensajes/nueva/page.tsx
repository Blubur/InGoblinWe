'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { CommunityShell, refreshMessageCount } from '../../../components/CommunityShell';
import { TemplatePage } from '../../../components/CommunityCustomization';
import { PostEditor } from '../../../components/PostEditor';
import { RecipientPicker, useRecipients } from '../../../components/RecipientPicker';
import { DraftNotice, useDraft } from '../../../components/useDraft';
import { api, MAX_PARTICIPANTS, type ConversationDetail } from '../../../lib/api';

/** Esta página solo usa los datos generales; lo suyo es el formulario. */
const NO_DATA: Record<string, unknown> = {};

export default function NewConversationPage() {
  return <CommunityShell>{() => <NewConversation />}</CommunityShell>;
}

function NewConversation() {
  const router = useRouter();
  const { members, error: membersError } = useRecipients();
  const [to, setTo] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const draft = useDraft('privado:nuevo', body, setBody);

  // ?para=<id>: desde el miniperfil o el perfil, la persona ya viene elegida.
  useEffect(() => {
    if (!members) return;
    const para = new URLSearchParams(window.location.search).get('para');
    if (para && members.some((m) => m.userId === para)) setTo((current) => (current.includes(para) ? current : [para, ...current]));
  }, [members]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (to.length === 0) return setError('Elige al menos a una persona');
    setBusy(true);
    setError(undefined);
    const result = await api<{ conversation: ConversationDetail }>('/conversations', {
      method: 'POST',
      body: { subject, participantIds: to, body },
    });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    draft.clear();
    refreshMessageCount();
    router.push(`/mensajes/${result.data.conversation.id}`);
  }

  // Partes interactivas: las usan el diseño original y {{ componentes.formulario }} de la plantilla.
  const form = (
    <>
      {membersError && <p className="error">{membersError}</p>}
      <form className="card form" onSubmit={send}>
        <div className="field">
          <span>Para</span>
          {members ? (
            <RecipientPicker members={members} value={to} onChange={setTo} max={MAX_PARTICIPANTS - 1} disabled={busy} />
          ) : (
            !membersError && <p className="notice">Cargando miembros…</p>
          )}
          <small className="muted">Hasta {MAX_PARTICIPANTS - 1} personas además de ti.</small>
        </div>
        <label>
          Asunto
          <input value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={200} required disabled={busy} />
        </label>
        <div className="field">
          <span>Mensaje</span>
          <PostEditor value={body} onChange={setBody} disabled={busy} mentions={false} />
        </div>
        <DraftNotice draft={draft} />
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Enviando…' : 'Enviar'}
        </button>
      </form>
    </>
  );

  const fallback = (
    <>
      <p className="crumbs">
        <Link href="/">Inicio</Link>
        {' › '}
        <Link href="/mensajes">Mensajes</Link>
        {' › Nueva conversación'}
      </p>
      <h2 className="page-title">Nueva conversación</h2>
      {form}
    </>
  );

  return <TemplatePage name="nueva_conversacion" data={NO_DATA} components={{ formulario: () => form }} fallback={fallback} />;
}
