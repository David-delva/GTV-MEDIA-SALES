import { connect, TLSSocket } from 'node:tls';

type ResponseWaiter = {
  resolve: (lines: string[]) => void;
  reject: (error: Error) => void;
};

class SmtpConversation {
  private buffer = '';
  private currentResponse: string[] = [];
  private responses: string[][] = [];
  private waiters: ResponseWaiter[] = [];

  constructor(private readonly socket: TLSSocket) {
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      let newline = this.buffer.indexOf('\n');
      while (newline >= 0) {
        const line = this.buffer.slice(0, newline).replace(/\r$/, '');
        this.buffer = this.buffer.slice(newline + 1);
        this.currentResponse.push(line);
        if (/^\d{3} /.test(line)) {
          this.responses.push(this.currentResponse);
          this.currentResponse = [];
          this.flush();
        }
        newline = this.buffer.indexOf('\n');
      }
    });
    socket.on('error', (error) => this.fail(error));
    socket.on('close', () => this.fail(new Error('Connexion SMTP fermée prématurément.')));
  }

  read(): Promise<string[]> {
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.flush();
    });
  }

  async expect(code: number): Promise<void> {
    const lines = await this.read();
    const received = Number(lines[lines.length - 1]?.slice(0, 3));
    if (received !== code) throw new Error(`Réponse SMTP inattendue (${received || 'inconnue'}).`);
  }

  async command(command: string, expectedCode: number): Promise<void> {
    const response = this.read();
    this.socket.write(`${command}\r\n`);
    const lines = await response;
    const received = Number(lines[lines.length - 1]?.slice(0, 3));
    if (received !== expectedCode) throw new Error(`Commande SMTP refusée (${received || 'inconnue'}).`);
  }

  async data(content: string): Promise<void> {
    const response = this.read();
    this.socket.write(`${content}\r\n.\r\n`);
    const lines = await response;
    const received = Number(lines[lines.length - 1]?.slice(0, 3));
    if (received !== 250) throw new Error(`Envoi SMTP refusé (${received || 'inconnu'}).`);
  }

  private flush(): void {
    while (this.waiters.length > 0 && this.responses.length > 0) this.waiters.shift()!.resolve(this.responses.shift()!);
  }

  private fail(error: Error): void {
    while (this.waiters.length > 0) this.waiters.shift()!.reject(error);
  }
}

async function smtpSend(recipient: string, subject: string, bodyText: string): Promise<void> {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || 465);
  const username = process.env.SMTP_USER || '';
  const password = process.env.SMTP_PASSWORD || '';
  const from = process.env.SMTP_FROM || username;
  if (!username || !password || !from || port !== 465) throw new Error('Configuration SMTP absente ou invalide (TLS port 465 requis).');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)) {
    throw new Error('Adresse e-mail SMTP invalide.');
  }
  const socket = connect({host,port,servername:host});
  socket.setTimeout(15000,()=>socket.destroy(new Error('Délai SMTP dépassé.')));
  const smtp = new SmtpConversation(socket);
  try {
    await new Promise<void>((resolve,reject)=>{
      socket.once('secureConnect',resolve);
      socket.once('error',reject);
    });
    await smtp.expect(220);
    await smtp.command('EHLO gtv-media-sales',250);
    await smtp.command('AUTH LOGIN',334);
    await smtp.command(Buffer.from(username).toString('base64'),334);
    await smtp.command(Buffer.from(password).toString('base64'),235);
    await smtp.command(`MAIL FROM:<${from}>`,250);
    await smtp.command(`RCPT TO:<${recipient}>`,250);
    await smtp.command('DATA',354);
    const encodedSubject=Buffer.from(subject).toString('base64');
    const encodedBody=Buffer.from(bodyText).toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? '';
    const message=[
      `From: GTV Media Sales <${from}>`,
      `To: <${recipient}>`,
      `Subject: =?UTF-8?B?${encodedSubject}?=`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodedBody,
    ].join('\r\n');
    await smtp.data(message);
    await smtp.command('QUIT',221);
  } finally { socket.end(); }
}

export async function sendVerificationCode(recipient: string, code: string): Promise<void> {
  await smtpSend(
    recipient,
    'Votre code de vérification GTV Media Sales',
    `Votre code de vérification est : ${code}\n\nCe code expire dans 10 minutes et ne peut être utilisé qu'une seule fois. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.`
  );
}

export async function sendNotificationEmail(recipient: string, subject: string, body: string): Promise<void> {
  await smtpSend(recipient, subject.slice(0,180), body.slice(0,10000));
}
