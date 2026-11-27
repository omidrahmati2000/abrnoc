import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';

/** Every failure becomes {code,message}; unexpected errors never leak internals or SQL. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private log = new Logger('Errors');
  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const req = host.switchToHttp().getRequest();
    if (e instanceof HttpException) {
      const body = e.getResponse();
      const p: any = typeof body === 'string' ? { code: 'error', message: body } : body;
      const { statusCode, error, ...rest } = p;
      return res.status(e.getStatus()).json({ code: 'error', message: 'خطا', ...rest });
    }
    // body-parser errors (not HttpExceptions): oversized or malformed JSON are client mistakes, not server faults
    if (e?.type === 'entity.too.large' || e?.status === 413) return res.status(413).json({ code: 'payload_too_large', message: 'حجم درخواست بیش از حد مجاز است' });
    if (e?.type === 'entity.parse.failed') return res.status(400).json({ code: 'bad_json', message: 'درخواست نامعتبر است' });
    if (e?.code === '23505') return res.status(409).json({ code: 'duplicate', message: 'این مورد قبلاً ثبت شده است' });
    if (e?.code === '23503' || e?.code === '23514' || e?.code === '22P02') {
      return res.status(400).json({ code: 'invalid_reference', message: 'ورودی نامعتبر است' });
    }
    this.log.error({ err: { message: e?.message, stack: e?.stack, pgCode: e?.code }, url: req.url, reqId: req.id }, 'unhandled error');
    return res.status(500).json({ code: 'internal_error', message: 'خطای داخلی سرور؛ دوباره تلاش کنید', requestId: req.id });
  }
}
