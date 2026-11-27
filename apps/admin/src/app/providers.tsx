'use client';
import { useState, type ReactNode } from 'react';
import { DirectionProvider, MantineProvider, createTheme } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { ModalsProvider } from '@mantine/modals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const theme = createTheme({ primaryColor: 'indigo', fontFamily: 'Vazirmatn, system-ui, sans-serif', headings: { fontFamily: 'Vazirmatn, system-ui, sans-serif' }, defaultRadius: 'md' });

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 2000, retry: 1 } } }));
  return (
    <DirectionProvider initialDirection="rtl" detectDirection={false}>
      <MantineProvider theme={theme} defaultColorScheme="auto">
        <ModalsProvider><Notifications position="top-center" /><QueryClientProvider client={client}>{children}</QueryClientProvider></ModalsProvider>
      </MantineProvider>
    </DirectionProvider>
  );
}
