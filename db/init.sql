\getenv reminder_app_password REMINDER_APP_PASSWORD
CREATE ROLE reminder_app LOGIN PASSWORD :'reminder_app_password';
GRANT CONNECT ON DATABASE reminder TO reminder_app;
GRANT USAGE, CREATE ON SCHEMA public TO reminder_app;
