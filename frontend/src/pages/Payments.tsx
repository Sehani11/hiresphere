import { useState } from 'react';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { usePayments, usePayment, useRefundPayment, queryKeys } from '../hooks/useApi';
import { Payment } from '../types';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import { useToast } from '@/components/ui/toast';

const stripePromise = loadStripe(
  (import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined) ?? ''
);

const STATUS_VARIANT: Record<string, 'warning' | 'success' | 'destructive' | 'secondary'> = {
  pending: 'warning',
  succeeded: 'success',
  failed: 'destructive',
  refunded: 'secondary',
};

// ── Stripe checkout form ──────────────────────────────────────────────────────
function CheckoutForm({ onSuccess, onCancel }: { onSuccess: () => void; onCancel: () => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');

  const handlePay = async () => {
    if (!stripe || !elements) return;
    setPaying(true);
    setError('');

    // Required by Stripe.js: submit form before confirmPayment
    const { error: submitError } = await elements.submit();
    if (submitError) {
      setError(submitError.message ?? 'Please check your payment details.');
      setPaying(false);
      return;
    }

    const { error: stripeError } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: window.location.href },
      redirect: 'if_required',
    });

    if (stripeError) {
      setError(stripeError.message ?? 'Payment failed.');
      setPaying(false);
    } else {
      onSuccess();
    }
  };

  return (
    <div className="mt-4">
      <PaymentElement />
      {error && <Alert variant="destructive" className="mt-3">{error}</Alert>}
      <div className="flex gap-2 mt-4">
        <Button onClick={handlePay} disabled={paying || !stripe}>
          {paying ? 'Processing...' : 'Pay Now'}
        </Button>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// ── Single payment card ───────────────────────────────────────────────────────
function PaymentCard({ payment, userType }: { payment: Payment; userType: string }) {
  const [showCheckout, setShowCheckout] = useState(false);
  const { data: detail } = usePayment(showCheckout ? payment.paymentId : undefined);
  const refundMutation = useRefundPayment();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();

  const clientSecret = detail?.clientSecret ?? payment.clientSecret;

  const handleRefund = async () => {
    try {
      await refundMutation.mutateAsync(payment.paymentId);
      toast('Refund issued successfully.', 'success');
    } catch {
      toast('Refund failed.', 'error');
    }
  };

  const amountDisplay = `$${(payment.amount / 100).toFixed(2)}`;
  const date = new Date(payment.createdAt).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });

  return (
    <Card className="mb-3">
      <div className="flex justify-between items-start gap-4 flex-wrap">
        <div className="flex items-start gap-3.5 flex-1 min-w-0">
          <div className="w-[42px] h-[42px] rounded-[11px] bg-gradient-to-br from-emerald-100 to-emerald-200 grid place-items-center text-[1.1rem] shrink-0">
            💳
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-bold text-slate-900">{amountDisplay} <span className="font-normal text-slate-400 text-sm uppercase">{payment.currency}</span></div>
            <div className="text-sm text-slate-500 mt-0.5">
              Booking: <span className="font-mono text-xs">{payment.bookingId.slice(0, 8)}…</span>
              {' · '}{date}
            </div>
            {payment.stripePaymentIntentId && (
              <div className="text-xs text-slate-400 mt-0.5 font-mono">{payment.stripePaymentIntentId}</div>
            )}
          </div>
        </div>

        <div className="flex flex-col items-end gap-2 shrink-0">
          <Badge variant={STATUS_VARIANT[payment.status] ?? 'secondary'} dot>
            {payment.status.charAt(0).toUpperCase() + payment.status.slice(1)}
          </Badge>

          {userType === 'candidate' && payment.status === 'pending' && (
            <Button size="sm" onClick={() => setShowCheckout((v) => !v)}>
              {showCheckout ? 'Hide' : '💳 Pay Now'}
            </Button>
          )}

          {payment.status === 'succeeded' && (
            <Button
              size="sm"
              variant="destructive"
              disabled={refundMutation.isPending}
              onClick={handleRefund}
            >
              {refundMutation.isPending ? 'Refunding...' : 'Refund'}
            </Button>
          )}
        </div>
      </div>

      {/* Stripe Elements checkout */}
      {showCheckout && userType === 'candidate' && payment.status === 'pending' && (
        <div className="mt-4 pt-4 border-t border-slate-200">
          {!clientSecret ? (
            <div className="flex items-center gap-2 text-slate-500 text-sm">
              <div className="w-4 h-4 border-2 border-slate-200 border-t-indigo-500 rounded-full animate-spin" />
              Loading payment form…
            </div>
          ) : (
            <Elements stripe={stripePromise} options={{ clientSecret, appearance: { theme: 'stripe' } }}>
              <CheckoutForm
                onSuccess={() => {
                  setShowCheckout(false);
                  toast('Payment successful! Your session is confirmed.', 'success');
                  void qc.invalidateQueries({ queryKey: queryKeys.payments(user?.userId ?? '') });
                  void qc.invalidateQueries({ queryKey: queryKeys.bookings(user?.userId ?? '') });
                  void qc.invalidateQueries({ queryKey: queryKeys.dashboardStats(user?.userId ?? '') });
                }}
                onCancel={() => setShowCheckout(false)}
              />
            </Elements>
          )}
        </div>
      )}
    </Card>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function Payments() {
  const { user } = useAuth();
  const { data: payments = [], isLoading, error } = usePayments();
  const { toast } = useToast();
  void toast; // toast available if needed

  const totalPaid = payments
    .filter((p) => p.status === 'succeeded')
    .reduce((sum, p) => sum + p.amount, 0);

  const pendingCount = payments.filter((p) => p.status === 'pending').length;

  return (
    <div className="max-w-[1100px] w-full mx-auto py-9 px-7 max-sm:py-5 max-sm:px-3.5">
      <div className="text-[1.65rem] font-extrabold text-slate-900 tracking-tight leading-tight max-sm:text-[1.35rem]">
        Payments
      </div>

      {/* Summary stats */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4 my-6">
        <div className="bg-white border border-slate-200 rounded-[14px] py-[22px] px-5 shadow-sm">
          <div className="text-[0.75rem] font-bold text-slate-400 uppercase tracking-wide mb-1">Total Paid</div>
          <div className="text-[1.8rem] font-extrabold text-emerald-600">${(totalPaid / 100).toFixed(2)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-[14px] py-[22px] px-5 shadow-sm">
          <div className="text-[0.75rem] font-bold text-slate-400 uppercase tracking-wide mb-1">Total Payments</div>
          <div className="text-[1.8rem] font-extrabold text-slate-900">{payments.length}</div>
        </div>
        {pendingCount > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-[14px] py-[22px] px-5 shadow-sm">
            <div className="text-[0.75rem] font-bold text-amber-600 uppercase tracking-wide mb-1">Awaiting Payment</div>
            <div className="text-[1.8rem] font-extrabold text-amber-700">{pendingCount}</div>
          </div>
        )}
      </div>

      {!import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY && (
        <Alert className="mb-5">
          <strong>VITE_STRIPE_PUBLISHABLE_KEY</strong> is not set. Add your Stripe publishable key (pk_test_…) to <code>frontend/.env.local</code> to enable card payments.
        </Alert>
      )}

      {error && <Alert variant="destructive" className="mb-4">Failed to load payments.</Alert>}

      {isLoading ? (
        <div className="flex items-center justify-center gap-3 py-20 text-slate-500 text-sm font-medium">
          <div className="w-[22px] h-[22px] border-[2.5px] border-slate-200 border-t-indigo-500 rounded-full animate-spin shrink-0" />
          Loading payments…
        </div>
      ) : payments.length === 0 ? (
        <div className="text-center py-20 px-6 text-slate-500">
          <div className="text-[3.2rem] mb-3.5">💳</div>
          <h3 className="text-[1.1rem] font-bold text-slate-900 mb-1.5">No payments yet</h3>
          <p className="text-sm max-w-[300px] mx-auto leading-relaxed">
            {user!.userType === 'candidate'
              ? 'Payments are created when you book a session with a paid interviewer.'
              : 'Payments from candidates will appear here.'}
          </p>
        </div>
      ) : (
        <div>
          {pendingCount > 0 && (
            <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 mb-4">
              You have <strong>{pendingCount}</strong> pending payment{pendingCount > 1 ? 's' : ''}. Click <strong>Pay Now</strong> to complete {pendingCount > 1 ? 'them' : 'it'}.
            </p>
          )}
          {payments.map((p) => (
            <PaymentCard key={p.paymentId} payment={p} userType={user!.userType} />
          ))}
        </div>
      )}
    </div>
  );
}
