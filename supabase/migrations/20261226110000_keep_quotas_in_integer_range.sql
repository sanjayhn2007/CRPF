-- Existing leave RPCs add the two quota columns as 32-bit integers.
-- A large safe value removes practical annual caps without overflowing that sum.
update public.leave_policy
set el_quota = 1000000,
    cl_quota = 1000000
where id = true;
