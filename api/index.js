let appPromise = null;

function getApp() {
  if (!appPromise) {
    appPromise = import('../backend/dist/app.js')
      .then((module) => module.default || module.app || module)
      .catch((error) => {
        appPromise = null;
        throw error;
      });
  }
  return appPromise;
}

function formatStartupError(error) {
  const rawMessage = error instanceof Error ? error.message : String(error);
  if (rawMessage.includes('Invalid backend environment configuration:')) {
    const missingKeys = rawMessage
      .split('\n')
      .slice(1)
      .map((line) => line.split(':')[0]?.trim())
      .filter(Boolean);
    const keyHint = missingKeys.length > 0 ? ` (${missingKeys.join(', ')})` : '';
    return {
      code: 'BACKEND_ENV_MISCONFIGURED',
      message: `Backend environment variables are missing or invalid on the server${keyHint}. Check Vercel Project Settings -> Environment Variables.`,
    };
  }
  return {
    code: 'BACKEND_STARTUP_ERROR',
    message: 'Quicky backend failed to start. Check Vercel Function Runtime Logs for details.',
  };
}

export default async function handler(req, res) {
  let app;
  try {
    app = await getApp();
  } catch (error) {
    console.error('[api/index] Failed to load Quicky backend:', error);
    const formatted = formatStartupError(error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ success: false, error: formatted }));
    }
    return;
  }

  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      res.off('finish', done);
      res.off('close', done);
      res.off('error', done);
      resolve();
    };
    res.once('finish', done);
    res.once('close', done);
    res.once('error', done);

    try {
      app(req, res, (err) => {
        if (err && !res.headersSent) {
          console.error('[api/index] Unhandled Express error:', err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              success: false,
              error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' },
            }),
          );
        }
        done();
      });
    } catch (err) {
      console.error('[api/index] Synchronous Express error:', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            success: false,
            error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' },
          }),
        );
      }
      done();
    }
  });
}
