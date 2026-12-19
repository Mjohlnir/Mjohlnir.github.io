import { getAtlasConfig, getSupabase } from '@/src/lib/supabase';

export const GOOGLE_DRIVE_BACKUP_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GOOGLE_GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

export interface GoogleDriveBackupFile {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
}

export class GoogleWorkspaceAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleWorkspaceAuthError';
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function wrapBase6476(b64: string): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join('\r\n');
}

export function buildBackupFileName(date = new Date()): string {
  const iso = date.toISOString().slice(0, 10);
  return `manga-atlas-backup-${iso}.json`;
}

export async function requestGoogleWorkspaceAccess(
  scopes: string[] = [GOOGLE_DRIVE_BACKUP_SCOPE, GOOGLE_GMAIL_SEND_SCOPE],
): Promise<{ externalAuthUrl?: string }> {
  const db = getSupabase();
  const cfg = getAtlasConfig();
  const redirectTo =
    typeof window !== 'undefined' && window.location.origin
      ? `${window.location.origin}${window.location.pathname}`
      : cfg.siteUrl;
  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;

  const { data, error } = await db.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      scopes: scopes.join(' '),
      queryParams: {
        access_type: 'offline',
        prompt: 'consent',
      },
      ...(isInIframe ? { skipBrowserRedirect: true } : {}),
    },
  });

  if (error) {
    throw error;
  }
  if (isInIframe && data?.url) {
    return { externalAuthUrl: data.url };
  }
  return {};
}

export async function uploadBackupToGoogleDrive(
  accessToken: string,
  backupData: Record<string, unknown>,
  fileName = buildBackupFileName(),
): Promise<GoogleDriveBackupFile> {
  if (!accessToken) {
    throw new GoogleWorkspaceAuthError('Conecte sua conta Google com permissão para o Drive.');
  }

  const boundary = `atlas_backup_${Math.random().toString(36).slice(2, 12)}`;
  const metadata = {
    name: fileName,
    mimeType: 'application/json',
    description: 'Backup completo do Manga Atlas',
  };
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(backupData, null, 2),
    `--${boundary}--`,
  ].join('\r\n');

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );

  if (res.status === 401 || res.status === 403) {
    throw new GoogleWorkspaceAuthError(
      'Permissão do Google Drive ausente ou expirada. Reconecte sua conta Google para liberar o envio.',
    );
  }
  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(errJson?.error?.message || `Falha ao enviar para o Google Drive (HTTP ${res.status}).`);
  }

  return (await res.json()) as GoogleDriveBackupFile;
}

export async function listGoogleDriveBackups(
  accessToken: string,
): Promise<GoogleDriveBackupFile[]> {
  if (!accessToken) {
    throw new GoogleWorkspaceAuthError('Conecte sua conta Google com permissão para o Drive.');
  }

  const q = encodeURIComponent(
    "mimeType = 'application/json' and trashed = false and name contains 'manga-atlas'",
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=20&fields=files(id,name,modifiedTime,size,webViewLink)`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401 || res.status === 403) {
    throw new GoogleWorkspaceAuthError(
      'Permissão do Google Drive ausente ou expirada. Reconecte sua conta Google para listar seus backups.',
    );
  }
  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(errJson?.error?.message || `Falha ao consultar Google Drive (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as { files?: GoogleDriveBackupFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function downloadGoogleDriveBackup(
  accessToken: string,
  fileId: string,
): Promise<Record<string, unknown>> {
  if (!accessToken) {
    throw new GoogleWorkspaceAuthError('Conecte sua conta Google com permissão para o Drive.');
  }
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(fileId)) {
    throw new Error('Identificador de arquivo inválido.');
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (res.status === 401 || res.status === 403) {
    throw new GoogleWorkspaceAuthError(
      'Permissão do Google Drive ausente ou expirada. Reconecte sua conta Google para importar.',
    );
  }
  if (!res.ok) {
    throw new Error(`Falha ao baixar backup do Google Drive (HTTP ${res.status}).`);
  }

  return (await res.json()) as Record<string, unknown>;
}

export function encodeMimeHeaderUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return `=?UTF-8?B?${bytesToBase64(bytes)}?=`;
}

export async function sendBackupEmailViaGmail(
  accessToken: string,
  recipientEmail: string,
  backupData: Record<string, unknown>,
  fileName = buildBackupFileName(),
): Promise<{ id?: string }> {
  if (!accessToken) {
    throw new GoogleWorkspaceAuthError('Conecte sua conta Google com permissão para enviar e-mail.');
  }
  const to = recipientEmail.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    throw new Error('Informe um endereço de e-mail válido.');
  }

  const jsonString = JSON.stringify(backupData, null, 2);
  const jsonBytes = new TextEncoder().encode(jsonString);
  if (jsonBytes.length > 18 * 1024 * 1024) {
    throw new Error(
      'O arquivo de backup ultrapassa 18 MB (limite de anexo do Gmail). Use "Salvar no Google Drive" para backups grandes.',
    );
  }

  const boundary = `atlas_mail_${Math.random().toString(36).slice(2, 12)}`;
  const subject = encodeMimeHeaderUtf8(`Backup Manga Atlas (${fileName.replace(/\.json$/, '')})`);
  const dateLabel = new Date().toLocaleString('pt-BR');
  const textBody = [
    'Olá!',
    '',
    `Segue em anexo a cópia de backup completo da sua conta no Manga Atlas gerada em ${dateLabel}.`,
    'Para restaurar, acesse Importar e Backup > Restaurar a partir de backup (.json) e selecione o arquivo anexo.',
  ].join('\r\n');

  const safeAttachmentName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const rawMime = [
    `To: ${to}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    textBody,
    '',
    `--${boundary}`,
    `Content-Type: application/json; name="${safeAttachmentName}"`,
    `Content-Disposition: attachment; filename="${safeAttachmentName}"`,
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase6476(bytesToBase64(jsonBytes)),
    '',
    `--${boundary}--`,
  ].join('\r\n');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: toBase64Url(rawMime) }),
  });

  if (res.status === 401 || res.status === 403) {
    throw new GoogleWorkspaceAuthError(
      'Permissão do Gmail ausente ou expirada. Reconecte sua conta Google para enviar o backup por e-mail.',
    );
  }
  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(errJson?.error?.message || `Falha ao enviar e-mail pelo Gmail (HTTP ${res.status}).`);
  }

  return (await res.json().catch(() => ({}))) as { id?: string };
}
