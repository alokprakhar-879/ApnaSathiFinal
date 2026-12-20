import { useEffect, useState, type FormEvent } from 'react';
import { Download, HeartPulse, ShieldCheck, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  deleteHealthNeedsProfile,
  deleteMyAccount,
  exportMyData,
  getConsents,
  getHealthNeedsProfile,
  saveHealthNeedsProfile,
  updateConsents,
} from '../api/adminPrivacyApi.js';
import { Button, Card, Toast } from '../components/ui/index.js';

export function PrivacyAndHealthPage() {
  const { t } = useTranslation();

  const [consentGiven, setConsentGiven] = useState(false);
  const [mobilityNeeds, setMobilityNeeds] = useState('');
  const [allergies, setAllergies] = useState('');
  const [regularMedicines, setRegularMedicines] = useState('');
  const [preferredHospital, setPreferredHospital] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const [h, c] = await Promise.all([getHealthNeedsProfile(), getConsents()]);
      if (h.ok && h.data.profile) {
        setConsentGiven(h.data.profile.consentGiven);
        setMobilityNeeds(h.data.profile.mobilityNeeds ?? '');
        setAllergies(h.data.profile.allergies ?? '');
        setRegularMedicines(h.data.profile.regularMedicines ?? '');
        setPreferredHospital(h.data.profile.preferredDoctorOrHospital ?? '');
        setEmergencyContactName(h.data.profile.emergencyContactName ?? '');
        setEmergencyContactPhone(h.data.profile.emergencyContactPhone ?? '');
      }
      if (c.ok && c.data.consents) {
        setMarketingConsent(c.data.consents.marketingConsent);
      }
    })();
  }, []);

  const handleSaveHealth = async (e: FormEvent) => {
    e.preventDefault();
    const res = await saveHealthNeedsProfile({
      consentGiven,
      mobilityNeeds: mobilityNeeds.trim() || undefined,
      allergies: allergies.trim() || undefined,
      regularMedicines: regularMedicines.trim() || undefined,
      preferredDoctorOrHospital: preferredHospital.trim() || undefined,
      emergencyContactName: emergencyContactName.trim() || undefined,
      emergencyContactPhone: emergencyContactPhone.trim() || undefined,
    });
    if (res.ok) setNotice('Health & needs profile saved.');
  };

  const handleExport = async () => {
    const res = await exportMyData();
    if (res.ok) {
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'saathi-my-data.json';
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Your data export has downloaded.');
    }
  };

  const handleDeleteAccount = async () => {
    const res = await deleteMyAccount();
    if (res.ok && res.data.deleted) {
      setNotice(res.data.retainedExceptions?.[0] ?? 'Account deleted.');
    }
  };

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '820px', display: 'grid', gap: '1.25rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <ShieldCheck size={28} color="var(--color-primary)" aria-hidden="true" />
          <h1 style={{ margin: 0 }}>{t('privacy.title')}</h1>
        </div>

        {notice ? <Toast tone="info" message={notice} onDismiss={() => setNotice(null)} /> : null}

        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
            <HeartPulse size={24} color="var(--color-action)" aria-hidden="true" />
            <h2 style={{ margin: 0 }}>{t('privacy.healthTitle')}</h2>
          </div>
          <form onSubmit={(e) => void handleSaveHealth(e)} style={{ display: 'grid', gap: '0.85rem' }}>
            <label style={{ display: 'flex', gap: '0.65rem', alignItems: 'center', fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={consentGiven}
                onChange={(e) => setConsentGiven(e.target.checked)}
                style={{ width: 24, height: 24 }}
              />
              <span>{t('privacy.healthConsent')}</span>
            </label>
            <input
              className="saathi-input"
              placeholder="Mobility needs (e.g. wheelchair, walking stick)"
              value={mobilityNeeds}
              onChange={(e) => setMobilityNeeds(e.target.value)}
            />
            <input
              className="saathi-input"
              placeholder="Allergies (optional)"
              value={allergies}
              onChange={(e) => setAllergies(e.target.value)}
            />
            <input
              className="saathi-input"
              placeholder="Regular medicines (optional)"
              value={regularMedicines}
              onChange={(e) => setRegularMedicines(e.target.value)}
            />
            <input
              className="saathi-input"
              placeholder="Preferred doctor or hospital"
              value={preferredHospital}
              onChange={(e) => setPreferredHospital(e.target.value)}
            />
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <Button type="submit" variant="action" disabled={!consentGiven}>
                {t('privacy.saveHealthCta')}
              </Button>
              <Button
                variant="ghost"
                onClick={() =>
                  void deleteHealthNeedsProfile().then(() => {
                    setConsentGiven(false);
                    setMobilityNeeds('');
                    setNotice('Health profile deleted.');
                  })
                }
              >
                {t('privacy.deleteHealthCta')}
              </Button>
            </div>
          </form>
        </Card>

        <Card>
          <h2>{t('privacy.consentsTitle')}</h2>
          <label style={{ display: 'flex', gap: '0.65rem', alignItems: 'center', fontWeight: 700, marginBottom: '1rem' }}>
            <input
              type="checkbox"
              checked={marketingConsent}
              onChange={(e) => {
                setMarketingConsent(e.target.checked);
                void updateConsents({ marketingConsent: e.target.checked });
              }}
              style={{ width: 22, height: 22 }}
            />
            <span>Receive optional service updates & tips</span>
          </label>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <Button variant="primary" icon={<Download size={20} />} onClick={() => void handleExport()}>
              {t('privacy.exportDataCta')}
            </Button>
            <Button variant="ghost" icon={<Trash2 size={20} />} onClick={() => void handleDeleteAccount()}>
              {t('privacy.deleteAccountCta')}
            </Button>
          </div>
          <p style={{ marginTop: '0.75rem', marginBottom: 0, color: 'var(--color-text-muted)' }}>
            {t('privacy.deleteNote')}
          </p>
        </Card>
      </div>
    </main>
  );
}
