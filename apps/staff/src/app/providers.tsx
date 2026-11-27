'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { DirectionProvider, MantineProvider, createTheme } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { ModalsProvider } from '@mantine/modals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const theme = createTheme({
  primaryColor: 'orange',
  fontFamily: 'Vazirmatn, system-ui, sans-serif',
  headings: { fontFamily: 'Vazirmatn, system-ui, sans-serif' },
  defaultRadius: 'md',
});

function RegisterServiceWorker() {
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    // networkMode 'always': when the browser says it is offline, still run the queries so the offline fallbacks (last known data) can answer instead of the screen hanging on a spinner
    defaultOptions: { queries: { staleTime: 2000, refetchOnWindowFocus: true, retry: 1, networkMode: 'always' } },
  }));
  return (
    <DirectionProvider initialDirection="rtl" detectDirection={false}>
      <MantineProvider theme={theme} defaultColorScheme="auto">
        <ModalsProvider>
          <RegisterServiceWorker />
          <Notifications position="top-center" />
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        </ModalsProvider>
      </MantineProvider>
    </DirectionProvider>
  );
}
