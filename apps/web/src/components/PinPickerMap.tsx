import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Crosshair } from 'lucide-react';

export interface MapPin {
  id: string;
  lat: number;
  lng: number;
  label: string;
  isApproximate?: boolean;
  isSelected?: boolean;
  status?: string;
}

interface PinPickerMapProps {
  center: { lat: number; lng: number };
  editable?: boolean;
  onPinChange?: (lat: number, lng: number) => void;
  pins?: MapPin[];
  onSelectPin?: (id: string) => void;
  heightClass?: string;
}

function makeCircleMarkerIcon(color: string, active = false): L.DivIcon {
  const size = active ? 24 : 18;
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:3px solid #FFFDF9;box-shadow:0 2px 8px rgba(43,33,27,0.35);"></div>`,
  });
}

export function PinPickerMap({
  center,
  editable = false,
  onPinChange,
  pins = [],
  onSelectPin,
  heightClass = 'h-72 lg:h-[calc(100vh-11rem)]',
}: PinPickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const editableMarkerRef = useRef<L.Marker | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom: 14,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    if (editable) {
      map.on('click', (e: L.LeafletMouseEvent) => {
        onPinChange?.(
          Number(e.latlng.lat.toFixed(6)),
          Number(e.latlng.lng.toFixed(6)),
        );
      });
    }

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      editableMarkerRef.current = null;
    };
  }, []);

  // Keep editable pin synchronized
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !editable) return;

    if (!editableMarkerRef.current) {
      const marker = L.marker([center.lat, center.lng], {
        draggable: true,
        icon: makeCircleMarkerIcon('#C86D3B', true),
      }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onPinChange?.(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
      });
      editableMarkerRef.current = marker;
    } else {
      editableMarkerRef.current.setLatLng([center.lat, center.lng]);
    }
    map.panTo([center.lat, center.lng]);
  }, [center.lat, center.lng, editable]);

  // Render read-only case pins (coarse circles vs exact pins)
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group || editable) return;

    group.clearLayers();
    for (const pin of pins) {
      const color =
        pin.status === 'VERIFIED' || pin.status === 'RESOLVED'
          ? '#3B6E5C'
          : pin.status === 'FLAGGED'
            ? '#B5473A'
            : '#C86D3B';

      if (pin.isApproximate) {
        const circle = L.circle([pin.lat, pin.lng], {
          radius: 550,
          color,
          fillColor: color,
          fillOpacity: 0.14,
          weight: 2,
          dashArray: '6 4',
        });
        circle.on('click', () => onSelectPin?.(pin.id));
        circle.bindTooltip(`${pin.label} (Approx. area)`, { direction: 'top' });
        circle.addTo(group);
      } else {
        const marker = L.marker([pin.lat, pin.lng], {
          icon: makeCircleMarkerIcon(color, pin.isSelected),
        });
        marker.on('click', () => onSelectPin?.(pin.id));
        marker.bindTooltip(pin.label, { direction: 'top' });
        marker.addTo(group);
      }
    }

    const selected = pins.find((p) => p.isSelected) ?? pins[0];
    if (selected) {
      map.panTo([selected.lat, selected.lng]);
    }
  }, [pins, editable]);

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        mapRef.current?.setView([lat, lng], 15);
        onPinChange?.(lat, lng);
      },
      () => {
        // Silent fallback if permission denied
      },
      { enableHighAccuracy: true, timeout: 6000 },
    );
  };

  return (
    <div className="relative overflow-hidden rounded-2xl border border-[#E8DFD3] bg-[#FFFDF9]">
      <div ref={containerRef} className={`w-full ${heightClass}`} />
      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E8DFD3] bg-[#FFFDF9] px-3.5 py-2.5 text-xs text-[#6B5B51]">
          <span>
            Tap map or drag pin: {center.lat.toFixed(4)}, {center.lng.toFixed(4)}
          </span>
          <button
            type="button"
            onClick={handleUseMyLocation}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E8DFD3] bg-[#FAF6F0] px-3 text-xs font-medium text-[#2B211B] hover:border-[#C86D3B]"
          >
            <Crosshair className="h-3.5 w-3.5 text-[#C86D3B]" />
            Center on me
          </button>
        </div>
      )}
    </div>
  );
}
