import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  LEGAL_DOC_VERSIONS,
  type BookingServiceType,
  type VehicleType,
} from '@saathi/shared';
import { presignKycUpload, submitVolunteerKyc } from '../api/adminPrivacyApi.js';
import { ackVolunteerGuidance, onboardVolunteer } from '../api/volunteerApi.js';
import { Button, Card, NotEmergencyNoticeCard, Toast } from '../components/ui/index.js';

export function VolunteerOnboardingPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [stepPhase, setStepPhase] = useState<'profile' | 'kyc' | 'guidance'>('profile');
  const [name, setName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('+91');
  const [isAdultConfirmed, setIsAdultConfirmed] = useState(false);
  const [services, setServices] = useState<BookingServiceType[]>(['errand', 'hospital']);
  const [languages, setLanguages] = useState<Array<'en' | 'hi' | 'bho' | 'mai'>>(['hi', 'en']);
  const [vehicle, setVehicle] = useState<VehicleType>('bike');
  const [availabilityHours, setAvailabilityHours] = useState('08:00-20:00');
  const [locationConsent, setLocationConsent] = useState(false);

  // Part 5 KYC fields
  const [idFile, setIdFile] = useState<File | null>(null);
  const [selfieFile, setSelfieFile] = useState<File | null>(null);
  const [refName, setRefName] = useState('');
  const [refPhone, setRefPhone] = useState('+91');
  const [agreementAccepted, setAgreementAccepted] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggleService = (svc: BookingServiceType) => {
    setServices((prev) => (prev.includes(svc) ? prev.filter((x) => x !== svc) : [...prev, svc]));
  };

  const toggleLang = (lang: 'en' | 'hi' | 'bho' | 'mai') => {
    setLanguages((prev) => (prev.includes(lang) ? prev.filter((x) => x !== lang) : [...prev, lang]));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdultConfirmed || !locationConsent || services.length === 0 || languages.length === 0) {
      setErrorMsg(t('booking.errors.generic'));
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await onboardVolunteer({
        name: name.trim(),
        phoneNumber: phoneNumber.trim(),
        isAdultConfirmed: true,
        servicesOffered: services,
        languages,
        vehicle,
        availabilityHours,
        locationConsentGiven: true,
      });
      if (!res.ok) {
        setErrorMsg(res.data.message ?? t('booking.errors.generic'));
        return;
      }
      setStepPhase('kyc');
    } finally {
      setBusy(false);
    }
  };

  const handleKycSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!agreementAccepted || !refName.trim()) {
      setErrorMsg(t('booking.errors.generic'));
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const idType = (idFile?.type === 'image/png' ? 'image/png' : 'image/jpeg') as 'image/jpeg' | 'image/png';
      const selfieType = (selfieFile?.type === 'image/png' ? 'image/png' : 'image/jpeg') as 'image/jpeg' | 'image/png';
      const p1 = await presignKycUpload('gov_id', idType, idFile?.size ?? 80_000);
      const p2 = await presignKycUpload('selfie', selfieType, selfieFile?.size ?? 70_000);
      if (!p1.ok || !p2.ok) {
        setErrorMsg(t('booking.errors.generic'));
        return;
      }
      const res = await submitVolunteerKyc({
        idDocumentS3Key: p1.data.s3Key,
        selfieS3Key: p2.data.s3Key,
        localReferenceName: refName.trim(),
        localReferencePhone: refPhone.trim(),
        volunteerAgreementAccepted: true,
      });
      if (!res.ok) {
        setErrorMsg(t('booking.errors.generic'));
        return;
      }
      setStepPhase('guidance');
    } finally {
      setBusy(false);
    }
  };

  const handleAckGuidance = async () => {
    setBusy(true);
    try {
      await ackVolunteerGuidance();
      navigate('/volunteer/dashboard', { replace: true });
    } finally {
      setBusy(false);
    }
  };

  if (stepPhase === 'kyc') {
    return (
      <main id="main-content" className="section">
        <div className="container" style={{ maxWidth: '680px' }}>
          <Card>
            <h1>{t('kyc.title')}</h1>
            {errorMsg ? <Toast tone="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} /> : null}
            <form onSubmit={(e) => void handleKycSubmit(e)} style={{ display: 'grid', gap: '1rem' }}>
              <label style={{ fontWeight: 700 }}>
                {t('kyc.idUploadLabel')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setIdFile(e.target.files?.[0] ?? null)}
                  style={{ display: 'block', marginTop: '0.35rem' }}
                />
              </label>

              <label style={{ fontWeight: 700 }}>
                {t('kyc.selfieUploadLabel')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="user"
                  onChange={(e) => setSelfieFile(e.target.files?.[0] ?? null)}
                  style={{ display: 'block', marginTop: '0.35rem' }}
                />
              </label>

              <div>
                <label htmlFor="kyc-ref-name" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                  {t('kyc.refNameLabel')}
                </label>
                <input
                  id="kyc-ref-name"
                  className="saathi-input"
                  type="text"
                  value={refName}
                  onChange={(e) => setRefName(e.target.value)}
                  required
                />
              </div>

              <div>
                <label htmlFor="kyc-ref-phone" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                  {t('kyc.refPhoneLabel')}
                </label>
                <input
                  id="kyc-ref-phone"
                  className="saathi-input"
                  type="tel"
                  value={refPhone}
                  onChange={(e) => setRefPhone(e.target.value)}
                  required
                />
              </div>

              <Card highlight>
                <strong>{t('kyc.bgCheckLabel')}</strong>
                <p style={{ margin: '0.25rem 0 0', color: 'var(--color-text-muted)' }}>
                  {t('kyc.bgCheckStub')}
                </p>
              </Card>

              <label style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', fontWeight: 700 }}>
                <input
                  type="checkbox"
                  checked={agreementAccepted}
                  onChange={(e) => setAgreementAccepted(e.target.checked)}
                  style={{ width: 24, height: 24 }}
                />
                <span>{t('kyc.agreementAccept', { version: LEGAL_DOC_VERSIONS.volunteerAgreement })}</span>
              </label>

              <Button type="submit" variant="action" fullWidth disabled={busy}>
                {t('kyc.submitKycCta')}
              </Button>
            </form>
          </Card>
        </div>
      </main>
    );
  }

  if (stepPhase === 'guidance') {
    return (
      <main id="main-content" className="section">
        <div className="container" style={{ maxWidth: '680px' }}>
          <Card highlight>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '1rem' }}>
              <ShieldCheck size={30} color="var(--color-primary)" aria-hidden="true" />
              <h1 style={{ margin: 0, fontSize: '1.75rem' }}>{t('volunteer.onboarding.guidanceTitle')}</h1>
            </div>
            <ul style={{ display: 'grid', gap: '0.75rem', paddingLeft: '1.25rem', marginBottom: '1.5rem' }}>
              <li>{t('volunteer.onboarding.guidanceItems.punctual')}</li>
              <li>{t('volunteer.onboarding.guidanceItems.respect')}</li>
              <li>{t('volunteer.onboarding.guidanceItems.mobility')}</li>
              <li><strong>{t('volunteer.onboarding.guidanceItems.noMedical')}</strong></li>
              <li><strong>{t('volunteer.onboarding.guidanceItems.privacy')}</strong></li>
              <li><strong>{t('volunteer.onboarding.guidanceItems.emergency')}</strong></li>
            </ul>
            <Button variant="action" fullWidth disabled={busy} onClick={() => void handleAckGuidance()}>
              {t('volunteer.onboarding.guidanceAckCta')}
            </Button>
          </Card>
        </div>
      </main>
    );
  }

  return (
    <main id="main-content" className="section">
      <div className="container" style={{ maxWidth: '680px' }}>
        <NotEmergencyNoticeCard />
        <Card>
          <h1>{t('volunteer.onboarding.title')}</h1>
          <p style={{ color: 'var(--color-text-muted)' }}>{t('volunteer.onboarding.subtitle')}</p>

          {errorMsg ? (
            <div style={{ marginBottom: '1rem' }}>
              <Toast tone="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'grid', gap: '1.15rem' }}>
            <div>
              <label htmlFor="vol-name" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                {t('volunteer.onboarding.nameLabel')}
              </label>
              <input
                id="vol-name"
                className="saathi-input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div>
              <label htmlFor="vol-phone" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                {t('volunteer.onboarding.phoneLabel')}
              </label>
              <input
                id="vol-phone"
                className="saathi-input"
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                required
              />
            </div>

            <div>
              <span style={{ display: 'block', fontWeight: 700, marginBottom: '0.4rem' }}>
                {t('volunteer.onboarding.servicesLabel')}
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                {(['errand', 'hospital', 'fullday'] as const).map((svc) => (
                  <Button
                    key={svc}
                    variant={services.includes(svc) ? 'primary' : 'secondary'}
                    onClick={() => toggleService(svc)}
                  >
                    {t(`booking.service.${svc}.title`)}
                  </Button>
                ))}
              </div>
            </div>

            <div>
              <span style={{ display: 'block', fontWeight: 700, marginBottom: '0.4rem' }}>
                {t('volunteer.onboarding.languagesLabel')}
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                {(['hi', 'en', 'bho', 'mai'] as const).map((l) => (
                  <Button
                    key={l}
                    variant={languages.includes(l) ? 'primary' : 'secondary'}
                    onClick={() => toggleLang(l)}
                  >
                    {l.toUpperCase()}
                  </Button>
                ))}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
              <div>
                <label htmlFor="vol-vehicle" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                  {t('volunteer.onboarding.vehicleLabel')}
                </label>
                <select
                  id="vol-vehicle"
                  className="saathi-input"
                  value={vehicle}
                  onChange={(e) => setVehicle(e.target.value as VehicleType)}
                >
                  <option value="bike">Bike</option>
                  <option value="car">Car</option>
                  <option value="none">None</option>
                </select>
              </div>
              <div>
                <label htmlFor="vol-hours" style={{ display: 'block', fontWeight: 700, marginBottom: '0.35rem' }}>
                  {t('volunteer.onboarding.availabilityLabel')}
                </label>
                <input
                  id="vol-hours"
                  className="saathi-input"
                  type="text"
                  value={availabilityHours}
                  onChange={(e) => setAvailabilityHours(e.target.value)}
                  required
                />
              </div>
            </div>

            <label style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={isAdultConfirmed}
                onChange={(e) => setIsAdultConfirmed(e.target.checked)}
                style={{ width: 24, height: 24 }}
              />
              <span>{t('volunteer.onboarding.adultConfirm')}</span>
            </label>

            <label style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={locationConsent}
                onChange={(e) => setLocationConsent(e.target.checked)}
                style={{ width: 24, height: 24 }}
              />
              <span>{t('volunteer.onboarding.locationConsent')}</span>
            </label>

            <Button type="submit" variant="action" fullWidth disabled={busy}>
              {t('volunteer.onboarding.submitCta')}
            </Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
