-- Avisos de citas al equipo (Jarvis). Corre todo junto.
alter table appointments add column if not exists team_reminded_at timestamptz;
notify pgrst, 'reload schema';

-- Revisa si los recordatorios cada 10 minutos ya estaban programados (debe salir 1 fila "iam-reminders").
select jobname, schedule, active from cron.job where jobname = 'iam-reminders';
