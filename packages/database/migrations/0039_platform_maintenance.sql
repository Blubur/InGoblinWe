-- Modo mantenimiento de toda la plataforma: mientras está activo, las comunidades muestran una página
-- de mantenimiento a todo el mundo salvo a las cuentas propietarias. El panel central sigue funcionando.

ALTER TABLE platform_settings
  ADD COLUMN maintenance_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN maintenance_message text NOT NULL DEFAULT '';
