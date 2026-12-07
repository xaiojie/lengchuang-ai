-- Grant Cool Admin business user read access to email verification & registration risk tables
GRANT SELECT ON `lengchuang_ai`.`email_verification_codes` TO 'lc_cool_business'@'%';
GRANT SELECT ON `lengchuang_ai`.`registration_risk_logs` TO 'lc_cool_business'@'%';
FLUSH PRIVILEGES;
