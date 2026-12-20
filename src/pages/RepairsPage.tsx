import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  type FormEvent,
  type MouseEvent,
} from 'react';
import {
  Plus,
  Search,
  Wrench,
  Clock,
  CheckCircle2,
  PackageCheck,
  Printer,
  Edit3,
  X,
  Phone,
  Laptop,
} from 'lucide-react';
import { formatDateTime, formatMoney } from '../lib/format';
import type { ToastType } from '../components/Toast';
import type { Repair, RepairInput, RepairStatus } from '../types/pos';

const STATUSES: readonly RepairStatus[] = ['Pending', 'Ready', 'Delivered'];
const FILTER_TABS: ReadonlyArray<'All' | RepairStatus> = ['All', ...STATUSES];

interface JobFormValues {
  customer_name: string;
  customer_phone: string;
  device: string;
  issue: string;
  estimated_cost: string;
  status: RepairStatus;
}

type JobModalState =
  | { mode: 'add'; form: JobFormValues }
  | { mode: 'edit'; id: number; form: JobFormValues };

interface RepairsPageProps {
  currency: string;
  notify: (message: string, type?: ToastType) => void;
  onRepairsChanged?: () => void;
  onPrintJobCard?: (job: Repair, autoPrint?: boolean) => void;
}

const EMPTY_JOB: JobFormValues = {
  customer_name: '',
  customer_phone: '',
  device: '',
  issue: '',
  estimated_cost: '',
  status: 'Pending',
};

export default function RepairsPage({
  currency,
  notify,
  onRepairsChanged,
  onPrintJobCard,
}: RepairsPageProps) {
  const [repairs, setRepairs] = useState<Repair[]>([]);
  const [search, setSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'All' | RepairStatus>('All');
  const [jobModal, setJobModal] = useState<JobModalState | null>(null);

  const loadRepairs = useCallback(async () => {
    try {
      const list = await window.api.getRepairs({ status: 'All' });
      setRepairs(list || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load repair jobs', 'error');
    }
  }, [notify]);

  useEffect(() => {
    void loadRepairs();
  }, [loadRepairs]);

  const counts = useMemo<Record<'All' | RepairStatus, number>>(() => {
    const c: Record<'All' | RepairStatus, number> = {
      All: repairs.length,
      Pending: 0,
      Ready: 0,
      Delivered: 0,
    };
    for (const r of repairs) {
      if (c[r.status] !== undefined) c[r.status] += 1;
    }
    return c;
  }, [repairs]);

  const filteredRepairs = useMemo<Repair[]>(() => {
    const q = search.trim().toLowerCase();
    return repairs.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.job_no.toLowerCase().includes(q) ||
        r.customer_name.toLowerCase().includes(q) ||
        (r.customer_phone && r.customer_phone.toLowerCase().includes(q)) ||
        r.device.toLowerCase().includes(q) ||
        r.issue.toLowerCase().includes(q)
      );
    });
  }, [repairs, search, statusFilter]);

  const openNewJobModal = () => {
    setJobModal({ mode: 'add', form: { ...EMPTY_JOB } });
  };

  const openEditJobModal = (job: Repair) => {
    setJobModal({
      mode: 'edit',
      id: job.id,
      form: {
        customer_name: job.customer_name,
        customer_phone: job.customer_phone || '',
        device: job.device,
        issue: job.issue,
        estimated_cost: String(job.estimated_cost ?? 0),
        status: job.status,
      },
    });
  };

  const handleSaveJob = async (
    e: FormEvent<HTMLFormElement> | MouseEvent<HTMLButtonElement>,
    shouldPrint = false
  ) => {
    e.preventDefault();
    if (!jobModal) return;

    const payload: RepairInput = {
      customer_name: jobModal.form.customer_name.trim(),
      customer_phone: jobModal.form.customer_phone.trim(),
      device: jobModal.form.device.trim(),
      issue: jobModal.form.issue.trim(),
      estimated_cost: Number(jobModal.form.estimated_cost || 0),
      status: jobModal.form.status,
    };

    try {
      let saved: Repair;
      if (jobModal.mode === 'add') {
        saved = await window.api.createRepair(payload);
        notify(`Created Job Card ${saved.job_no}`, 'success');
      } else {
        saved = await window.api.updateRepair(jobModal.id, payload);
        notify(`Updated Job Card ${saved.job_no}`, 'success');
      }
      setJobModal(null);
      await loadRepairs();
      onRepairsChanged?.();
      if (shouldPrint && saved) {
        onPrintJobCard?.(saved, true);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save repair job card', 'error');
    }
  };

  const handleStatusChange = async (job: Repair, nextStatus: RepairStatus) => {
    if (job.status === nextStatus) return;
    try {
      await window.api.updateRepairStatus(job.id, nextStatus);
      notify(`${job.job_no} marked as ${nextStatus}`, 'success');
      await loadRepairs();
      onRepairsChanged?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update job status', 'error');
    }
  };

  const statusBadgeStyle = (status: RepairStatus): string => {
    if (status === 'Pending') {
      return 'bg-amber-950/60 text-amber-300/90 border-amber-800/50';
    }
    if (status === 'Ready') {
      return 'bg-blue-950/60 text-blue-300/90 border-blue-800/50';
    }
    return 'bg-emerald-950/55 text-emerald-300/90 border-emerald-800/50';
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">Repairs &amp; Service Job Cards</h2>
          <p className="text-xs text-zinc-400">
            Track PC/laptop diagnostics, repair estimates, and customer pickup status
          </p>
        </div>

        <button
          type="button"
          onClick={openNewJobModal}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs border border-blue-500/40 shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" />
          New Repair Job Card
        </button>
      </div>

      {/* Status Filter Tabs & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-zinc-800/70 p-1 rounded-lg border border-zinc-700/70">
          {FILTER_TABS.map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 ${
                  active
                    ? 'bg-zinc-700 text-zinc-100 border border-zinc-600/80'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                <span>{st}</span>
                <span className="px-1.5 py-0.2 rounded bg-zinc-900/70 text-[10px] font-mono text-zinc-300">
                  {counts[st]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative flex-1 min-w-[260px] max-w-md">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search job no, customer, phone, or device..."
            className="w-full pl-10 pr-4 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700/80 focus:border-blue-500 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Job Cards List */}
      <div className="flex-1 overflow-y-auto space-y-3 pr-1">
        {filteredRepairs.length === 0 ? (
          <div className="py-20 text-center text-zinc-500 space-y-2">
            <Wrench className="w-10 h-10 mx-auto text-zinc-700" />
            <p className="text-sm font-medium text-zinc-400">No repair job cards found</p>
            <p className="text-xs">
              Click &ldquo;New Repair Job Card&rdquo; to check in a customer device.
            </p>
          </div>
        ) : (
          filteredRepairs.map((job) => (
            <div
              key={job.id}
              className="p-4 rounded-xl bg-zinc-800/75 border border-zinc-700/70 hover:border-zinc-600 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono font-semibold text-xs px-2.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-zinc-200">
                    {job.job_no}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-md text-[11px] font-medium border ${statusBadgeStyle(
                      job.status
                    )}`}
                  >
                    {job.status}
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    Received {formatDateTime(job.created_at)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span className="font-semibold text-zinc-100 text-sm">{job.customer_name}</span>
                  {job.customer_phone && (
                    <span className="inline-flex items-center gap-1 text-zinc-300 font-mono">
                      <Phone className="w-3 h-3 text-zinc-500" />
                      {job.customer_phone}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5 text-zinc-200 font-medium">
                    <Laptop className="w-3.5 h-3.5 text-blue-400" />
                    {job.device}
                  </span>
                </div>

                <p className="text-xs text-zinc-400 leading-relaxed">{job.issue}</p>
              </div>

              {/* Right Controls: Estimate + Status Switcher + Print/Edit */}
              <div className="flex flex-wrap md:flex-col items-end justify-between gap-2.5 shrink-0">
                <div className="text-right">
                  <div className="text-[10px] uppercase text-zinc-500">Estimated Cost</div>
                  <div className="text-base font-bold font-mono text-zinc-100">
                    {formatMoney(job.estimated_cost, currency)}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg bg-zinc-900 p-0.5 border border-zinc-700/80">
                    {STATUSES.map((st) => {
                      const active = job.status === st;
                      const Icon =
                        st === 'Pending' ? Clock : st === 'Ready' ? CheckCircle2 : PackageCheck;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => void handleStatusChange(job, st)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                            active
                              ? st === 'Pending'
                                ? 'bg-amber-600/90 text-white'
                                : st === 'Ready'
                                ? 'bg-blue-600 text-white'
                                : 'bg-emerald-600/90 text-white'
                              : 'text-zinc-400 hover:text-zinc-100'
                          }`}
                        >
                          <Icon className="w-3 h-3" />
                          {st}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => onPrintJobCard?.(job, false)}
                    className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-zinc-100 border border-zinc-700 transition-colors"
                    title="View & Print Job Card"
                  >
                    <Printer className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditJobModal(job)}
                    className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-zinc-100 border border-zinc-700 transition-colors"
                    title="Edit Job Details"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* ADD / EDIT REPAIR JOB MODAL */}
      {jobModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-800/70">
              <h3 className="font-semibold text-sm text-zinc-100">
                {jobModal.mode === 'add' ? 'Create Repair Job Card' : 'Edit Repair Job Card'}
              </h3>
              <button
                type="button"
                onClick={() => setJobModal(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveJob(e, false)}
              className="p-5 space-y-3.5 text-xs"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-300 font-medium mb-1">Customer Name *</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={jobModal.form.customer_name}
                    onChange={(e) =>
                      setJobModal({
                        ...jobModal,
                        form: { ...jobModal.form, customer_name: e.target.value },
                      })
                    }
                    placeholder="Customer full name"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 text-zinc-100 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-zinc-300 font-medium mb-1">Customer Phone</label>
                  <input
                    type="text"
                    value={jobModal.form.customer_phone}
                    onChange={(e) =>
                      setJobModal({
                        ...jobModal,
                        form: { ...jobModal.form, customer_phone: e.target.value },
                      })
                    }
                    placeholder="Contact phone number"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-zinc-100 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-zinc-300 font-medium mb-1">
                  Device / Model / Accessories Received *
                </label>
                <input
                  type="text"
                  required
                  value={jobModal.form.device}
                  onChange={(e) =>
                    setJobModal({
                      ...jobModal,
                      form: { ...jobModal.form, device: e.target.value },
                    })
                  }
                  placeholder="e.g. ASUS TUF Gaming F15 Laptop (with 180W Charger)"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 text-zinc-100 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-zinc-300 font-medium mb-1">
                  Fault / Issue Description *
                </label>
                <textarea
                  rows={3}
                  required
                  value={jobModal.form.issue}
                  onChange={(e) =>
                    setJobModal({
                      ...jobModal,
                      form: { ...jobModal.form, issue: e.target.value },
                    })
                  }
                  placeholder="e.g. No display on power-on, fan spins loudly, thermal repaste & BIOS diagnostics requested"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 text-zinc-100 focus:outline-none resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-300 font-medium mb-1">
                    Estimated Cost ({currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={jobModal.form.estimated_cost}
                    onChange={(e) =>
                      setJobModal({
                        ...jobModal,
                        form: { ...jobModal.form, estimated_cost: e.target.value },
                      })
                    }
                    placeholder="0.00"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-zinc-100 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-zinc-300 font-medium mb-1">Status</label>
                  <select
                    value={jobModal.form.status}
                    onChange={(e) =>
                      setJobModal({
                        ...jobModal,
                        form: { ...jobModal.form, status: e.target.value as RepairStatus },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 text-zinc-100 focus:outline-none"
                  >
                    {STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setJobModal(null)}
                  className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-700 font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-zinc-700 hover:bg-zinc-600 text-zinc-100 font-medium transition-colors"
                >
                  Save Job
                </button>
                {jobModal.mode === 'add' && (
                  <button
                    type="button"
                    onClick={(e) => void handleSaveJob(e, true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Save &amp; Print Card
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
