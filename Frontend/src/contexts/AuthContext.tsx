import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { User, UserRole } from '@/types';
import { useToast } from '@/hooks/use-toast';
import { useNavigate } from 'react-router-dom';
import { isTokenValid, getUserFromToken } from '@/utils/jwt';
import { apiService, API_BASE_URL, notifyStafflyScopeChanged } from '@/lib/api';
import { runBoundedPreLogoutCallCleanup } from '@/services/calling/callLogoutCoordinator';

interface LoginResponse {
  user_id: string;
  email: string;
  name: string;
  role: string; // Backend role format (e.g., "TeamLead", "Admin", etc.)
  department?: string;
  designation?: string;
  joining_date?: string;
  profile_photo?: string;
  access_token: string;
}

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (userData: LoginResponse) => Promise<void>;
  logout: (showToast?: boolean) => Promise<void>;
  updateUser: (user: User) => void;
  showDeadlineWarnings: boolean;
  setShowDeadlineWarnings: (show: boolean) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Mock user data for demo
const mockUsers: Record<string, User> = {
  'admin@company.com': {
    id: '1',
    email: 'admin@company.com',
    name: 'Admin User',
    role: 'admin',
    department: 'Management',
    designation: 'System Administrator',
    joiningDate: '2020-01-01',
    status: 'active',
    createdAt: '2020-01-01',
    updatedAt: '2024-01-01',
  },
  'hr@company.com': {
    id: '2',
    email: 'hr@company.com',
    name: 'HR Manager',
    role: 'hr',
    department: 'Human Resources',
    designation: 'HR Manager',
    joiningDate: '2020-02-01',
    status: 'active',
    createdAt: '2020-02-01',
    updatedAt: '2024-01-01',
  },
  'manager@company.com': {
    id: '3',
    email: 'manager@company.com',
    name: 'Project Manager',
    role: 'manager',
    department: 'Engineering',
    designation: 'Engineering Manager',
    joiningDate: '2020-03-01',
    status: 'active',
    createdAt: '2020-03-01',
    updatedAt: '2024-01-01',
  },
  'teamlead@company.com': {
    id: '4',
    email: 'teamlead@company.com',
    name: 'Team Lead',
    role: 'team_lead',
    department: 'Engineering',
    designation: 'Senior Developer',
    joiningDate: '2020-04-01',
    managerId: '3',
    status: 'active',
    createdAt: '2020-04-01',
    updatedAt: '2024-01-01',
  },
  'employee@company.com': {
    id: '5',
    email: 'employee@company.com',
    name: 'John Employee',
    role: 'employee',
    department: 'Engineering',
    designation: 'Software Developer',
    joiningDate: '2021-01-01',
    managerId: '3',
    teamLeadId: '4',
    status: 'active',
    createdAt: '2021-01-01',
    updatedAt: '2024-01-01',
  },
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [, setOtpSent] = useState(false);
  const [showDeadlineWarnings, setShowDeadlineWarnings] = useState(false);
  const logoutInFlightRef = useRef(false);
  const { toast } = useToast();
  const navigate = useNavigate();


  /**
   * Validates and restores user session from localStorage
   */
  const validateAndRestoreSession = async () => {
    setIsLoading(true);
    try {
      const storedToken = localStorage.getItem('token');
      const storedUser = localStorage.getItem('user');

      // If no token or user, clear everything
      if (!storedToken || !storedUser) {
        console.log('No stored token or user found');
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('userId');
        setUser(null);
        setIsLoading(false);
        return;
      }

      // First, do client-side validation (fast check)
      if (!isTokenValid(storedToken)) {
        console.warn('Restoration: Token is invalid or expired (client-side check)', {
          tokenPreview: storedToken.substring(0, 10) + '...',
          isValid: isTokenValid(storedToken)
        });
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('userId');
        setUser(null);
        setIsLoading(false);
        return;
      }

      // Optional: Verify with backend (uncomment if backend endpoint exists)
      // This provides server-side validation which is more secure
      // const verificationResult = await verifyTokenWithBackend(storedToken);
      // if (!verificationResult.valid) {
      //   console.warn('Token verification failed with backend:', verificationResult.message);
      //   localStorage.removeItem('token');
      //   localStorage.removeItem('user');
      //   localStorage.removeItem('userId');
      //   setUser(null);
      //   setIsLoading(false);
      //   return;
      // }

      // Token is valid, restore user session
      try {
        const user = JSON.parse(storedUser) as User;

        // Debug user object
        console.log('Restoration: Stored user object found:', {
          id: user.id,
          role: user.role,
          email: user.email
        });

        // Verify token payload matches stored user (optional extra check)
        const tokenUser = getUserFromToken(storedToken);
        console.log('Restoration: Token user data:', tokenUser);

        // Only reject if BOTH sides have non-empty values AND they definitively don't match.
        // If tokenUser.userId is undefined/null (JWT field not found), skip this check
        // to avoid false positives that log users out on every refresh.
        if (
          tokenUser &&
          tokenUser.userId &&
          user.id &&
          String(user.id) !== String(tokenUser.userId) &&
          user.email !== String(tokenUser.userId)
        ) {
          console.warn('Restoration: Token user ID does not match stored user ID', {
            tokenUserId: tokenUser.userId,
            storedUserId: user.id,
            userEmail: user.email
          });
          // For now, let's be lenient if the user is already found in storage
          // to prevent refresh-logouts. Just log it.
          // In the future, we can re-enable strict matching if needed.
        }

        setUser(user);
        notifyStafflyScopeChanged();
        console.log('Restoration: Session restored successfully');


      } catch (parseError) {
        console.error('Restoration: Error parsing stored user data:', parseError);
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('userId');
        setUser(null);
        notifyStafflyScopeChanged();
      }
    } catch (error) {
      console.error('Error validating session:', error);
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      localStorage.removeItem('userId');
      setUser(null);
      notifyStafflyScopeChanged();
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    // Validate and restore session on app initialization
    validateAndRestoreSession();
  }, []);

  // Map backend role values to frontend role values
  const mapRoleToFrontend = (backendRole: string): UserRole => {
    const roleMap: Record<string, UserRole> = {
      'admin': 'admin',
      'Admin': 'admin',
      'ADMIN': 'admin',
      'hr': 'hr',
      'HR': 'hr',
      'manager': 'manager',
      'Manager': 'manager',
      'MANAGER': 'manager',
      'teamlead': 'team_lead',
      'TeamLead': 'team_lead',
      'TEAM_LEAD': 'team_lead',
      'team_lead': 'team_lead',
      'employee': 'employee',
      'Employee': 'employee',
      'EMPLOYEE': 'employee',
    };

    const normalizedRole = backendRole?.trim();
    const mappedRole = roleMap[normalizedRole] || 'employee';
    console.log('Role mapping:', { backendRole, normalizedRole, mappedRole });
    return mappedRole;
  };

  const login = async (userData: LoginResponse) => {
    setIsLoading(true);
    try {
      console.log('AuthContext Login Data:', userData); // Debug log

      // Map backend role to frontend role format
      const frontendRole = mapRoleToFrontend(userData.role);

      // Create a user object from the API response
      const anyAuthData = userData as any;
      const user: User = {
        id: userData.user_id,
        email: userData.email,
        name: userData.name,
        role: frontendRole,
        department: userData.department || '',
        designation: userData.designation || '',
        joiningDate: userData.joining_date || new Date().toISOString(),
        profilePhoto: userData.profile_photo ? `${API_BASE_URL}/${userData.profile_photo}` : undefined,
        branch_id: anyAuthData.branch_id || anyAuthData.branchId,
        company_id: anyAuthData.company_id || anyAuthData.companyId,
        ...(anyAuthData.employee_id || anyAuthData.employeeId
          ? { employeeId: String(anyAuthData.employee_id || anyAuthData.employeeId) }
          : {}),
        status: 'active',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      console.log('Processed User Data:', user); // Debug log

      // Validate token before storing
      if (!isTokenValid(userData.access_token)) {
        console.error('Invalid token received from backend');
        toast({
          title: 'Login Failed',
          description: 'Invalid authentication token. Please try again.',
          variant: 'destructive',
        });
        setIsLoading(false);
        return;
      }

      // Store the user data and token
      setUser(user);
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('token', userData.access_token);
      localStorage.setItem('userId', user.id.toString());

      // Store scope IDs if provided by backend
      const anyUserData = userData as any;
      const branchId = anyUserData.branch_id || anyUserData.branchId;
      const companyId = anyUserData.company_id || anyUserData.companyId;

      if (branchId) localStorage.setItem('branchId', branchId.toString());
      if (companyId) localStorage.setItem('companyId', companyId.toString());
      notifyStafflyScopeChanged();

      toast({
        variant: 'success',
        title: 'Login Successful',
        description: `Welcome back, ${user.name}!`,
      });

      // Redirect to the appropriate dashboard based on role
      const company_slug = localStorage.getItem('company_slug');
      const roleRoutes: Record<UserRole, string> = {
        admin: company_slug ? `/${company_slug}/admin` : '/admin',
        hr: company_slug ? `/${company_slug}/hr` : '/hr',
        manager: company_slug ? `/${company_slug}/manager` : '/manager',
        team_lead: company_slug ? `/${company_slug}/team_lead` : '/team_lead',
        teamlead: company_slug ? `/${company_slug}/team_lead` : '/team_lead',
        employee: company_slug ? `/${company_slug}/employee` : '/employee',
        staff: company_slug ? `/${company_slug}/employee` : '/employee',
      };

      const redirectPath = roleRoutes[user.role];
      console.log('Redirecting to:', redirectPath, 'with slug:', company_slug); // Debug log

      if (!redirectPath) {
        console.error('Invalid role:', user.role);
        toast({
          title: 'Navigation Error',
          description: 'Invalid user role. Please contact support.',
          variant: 'destructive',
        });
        return;
      }

      // Call login resume endpoint to handle pause/resume functionality
      try {
        await apiService.recordAttendanceLogin(parseInt(user.id), new Date().toISOString());
      } catch (error) {
        // Don't block login if the resume API call fails
        console.warn('Failed to record login resume:', error);
      }

      // Show deadline warnings after successful login
      setTimeout(() => {
        setShowDeadlineWarnings(true);
      }, 1000); // Small delay to let the navigation complete

      navigate(redirectPath);
    } catch (error) {
      console.error('Login error:', error);
      toast({
        title: 'Login Failed',
        description: 'There was an error processing your login. Please try again.',
        variant: 'destructive',
      });
    }

    setIsLoading(false);
    setOtpSent(false);
  };

  const logout = async (showToast = true) => {
    if (logoutInFlightRef.current) {
      return;
    }
    logoutInFlightRef.current = true;

    try {
      // Coordinate active/incoming call leave/cleanup BEFORE removing auth/tenant credentials
      await runBoundedPreLogoutCallCleanup();

      // Before logging out, record logout timestamp for pause/resume functionality
      try {
        if (user?.id) {
          await apiService.recordAttendanceLogout(parseInt(user.id), new Date().toISOString());
        }
      } catch (error) {
        // Don't block logout if the API call fails
        console.warn('Failed to record logout timestamp:', error);
      }
    } finally {
      setUser(null);
      localStorage.removeItem('user');
      localStorage.removeItem('token');
      localStorage.removeItem('userId');
      localStorage.removeItem('branchId');
      localStorage.removeItem('companyId');

      // Clear all session-related data
      sessionStorage.clear();
      notifyStafflyScopeChanged();

      if (showToast) {
        toast({
          title: 'Logged Out',
          description: 'You have been successfully logged out.',
        });
      }

      logoutInFlightRef.current = false;
      // Use replace to prevent going back to authenticated pages
      navigate('/login', { replace: true });
    }
  };

  const updateUser = (updatedUser: User) => {
    setUser(updatedUser);
    localStorage.setItem('user', JSON.stringify(updatedUser));
    notifyStafflyScopeChanged();
  };

  const value = {
    user,
    isAuthenticated: !!user,
    isLoading,
    login,
    logout,
    updateUser,
    showDeadlineWarnings,
    setShowDeadlineWarnings,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};