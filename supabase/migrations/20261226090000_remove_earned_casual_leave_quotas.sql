-- Remove annual E/L and C/L caps. Keep a large, safe value for older RPCs,
-- which still read these columns and add the quotas using 32-bit integers.
update public.leave_policy
set el_quota = 1000000,
    cl_quota = 1000000
where id = true;
