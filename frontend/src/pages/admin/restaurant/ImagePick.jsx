import { useState } from 'react';
import toast from 'react-hot-toast';
import { ImagePlus } from 'lucide-react';
import { uploadProductImage } from '../products/SharedComponents';
import { BASE_URL } from '../products/constants';

// Restoran menyusi: taom va menyu bo'limi (kategoriya) rasmi. Menyu va tex kartalar hamda Kategoriyalar tabida ishlatiladi.

export const imgSrc = u => (u && u.startsWith('/static') ? BASE_URL + u : u);

// Rasm tanlash: yuklaydi (Mahsulotlar sahifasidagi yuklash API), ko'rsatadi, olib tashlaydi. onChange(url | '')
export function ImagePick({ value, onChange, size = 'lg', t }) {
  const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error(t('restMenu.imageOnly')); return; }
    setBusy(true);
    try {
      const data = await uploadProductImage(file, false);
      onChange(data.url);
    } catch (err) {
      toast.error(err.response?.data?.detail || t('restMenu.imageUploadFailed'));
    } finally {
      setBusy(false);
    }
  };
  const box = size === 'lg' ? 'w-24 h-24 rounded-xl' : 'w-10 h-10 rounded-lg';
  return (
    <div className="flex items-center gap-3">
      <label className={`${box} flex-none border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center cursor-pointer hover:border-blue-400`}
             title={t('restMenu.imageUpload')}>
        {value ? <img src={imgSrc(value)} alt="" className="w-full h-full object-cover" />
          : <ImagePlus className={size === 'lg' ? 'w-7 h-7 text-slate-400' : 'w-4 h-4 text-slate-400'} />}
        <input type="file" accept="image/*" className="hidden" onChange={pick} disabled={busy} />
      </label>
      {size === 'lg' && (
        <div className="flex flex-col items-start gap-1 text-sm">
          <label className="text-blue-600 font-semibold cursor-pointer hover:underline">
            {busy ? t('restMenu.imageUploading') : (value ? t('restMenu.imageChange') : t('restMenu.imageUpload'))}
            <input type="file" accept="image/*" className="hidden" onChange={pick} disabled={busy} />
          </label>
          {value && !busy && (
            <button type="button" className="text-slate-500 hover:text-red-600" onClick={() => onChange('')}>{t('restMenu.imageRemove')}</button>
          )}
          <span className="text-[11px] text-slate-400">{t('restMenu.imageHint')}</span>
        </div>
      )}
    </div>
  );
}

