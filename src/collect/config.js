// Where finished sessions are uploaded: Neon project "keyless-data". These are public
// addresses, not secrets: the anonymous role they lead to may only INSERT (no reading,
// changing or deleting; see tools/db_schema.sql). Empty values = no upload (download instead).
export const DB = {
  dataApi: 'https://ep-steep-lab-bol5t526.apirest.c-11.us-east-2.aws.neon.tech/neondb/rest/v1',
  auth: 'https://ep-steep-lab-bol5t526.neonauth.c-11.us-east-2.aws.neon.tech/neondb/auth',
};
