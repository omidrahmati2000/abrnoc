'use client';
import { useEffect, useState } from 'react';
import { Text } from '@mantine/core';
import { OrderList } from '@/components/pos/OrderList';
import { OrderEditor } from '@/components/pos/OrderEditor';
import { useIsMobile } from '@/lib/responsive';
import { useQueue } from '@/lib/offline';

export default function PosPage() {
  const [selected, setSelected] = useState<string | null>(null);
  const mobile = useIsMobile();
  const { map } = useQueue();
  // an order made offline gets its real id when the server answers: follow it so the screen does not lose the order
  useEffect(() => { if (selected && map[selected]) setSelected(map[selected]); }, [selected, map]);
  // phones: one pane at a time (list -> order); wider screens: list beside the order
  if (mobile) return selected ? <OrderEditor key={selected} id={selected} onBack={() => setSelected(null)} /> : <OrderList selected={null} onSelect={setSelected} />;
  return (
    <div className="pos-grid">
      <OrderList selected={selected} onSelect={setSelected} />
      {selected ? <OrderEditor key={selected} id={selected} /> : <Text c="dimmed" ta="center" py="xl">یک سفارش را انتخاب کنید یا سفارش جدید بسازید</Text>}
    </div>
  );
}
